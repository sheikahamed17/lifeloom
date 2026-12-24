import { NextResponse } from 'next/server'
import { z } from '@/lib/z'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { getSession } from '@/lib/auth'
import { createDb } from '@/lib/db'
import { OpSchema, HLC_PATTERN, type Op } from '@/types/ops'
import { filterNewOps, orderOpsAfter, isTooFarAhead, pullCeiling, nextCursor, PULL_PAGE, PULL_CURSOR_PATTERN, parsePullCursor, encodePullCursor, nextPullCursor } from '@/lib/sync-server'
import { materializeRow } from '@/lib/materialize'
import { validateOpPayload } from '@/lib/op-validate'
import { isDemoMode } from '@/lib/demo'

// Ops handled per request. A bigger backlog is processed in turns: only handled
// ops are acknowledged, and the client re-sends the rest next time (it marks an
// op synced only when acknowledged), so even an older app version that sends its
// whole backlog converges instead of overrunning Worker/D1 limits.
// 50: each new op costs ~3 D1 queries, and 50 is the batch size this codebase
// already treats as safe (the 2026-08-05 1102 incident; account-autotag, plans).
export const MAX_OPS_PER_SYNC = 50

const RequestSchema = z.object({
  device_id: z.string().min(1),
  last_synced_hlc: z.string().regex(HLC_PATTERN, 'invalid cursor').optional(),
  // Present from this app version on: pull by arrival (see src/lib/sync-server.ts).
  // An older app sends only last_synced_hlc and keeps the HLC pull below.
  pull_cursor: z.string().regex(PULL_CURSOR_PATTERN, 'invalid pull cursor').optional(),
  new_ops: z.array(OpSchema),
})

// Do NOT use `runtime = 'edge'` — OpenNext makes the entire Worker the
// Workers runtime regardless; adding the directive doubles the wrapper and
// breaks `default` resolution.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const session = await getSession(req)
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const userId = session.user.id

  // The app always sends JSON; a form or text/plain body is not one of its requests.
  if (!(req.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return NextResponse.json({ error: 'expected application/json' }, { status: 415 })
  }
  const body = await req.json().catch(() => null)
  const parsed = RequestSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const nowMs = Date.now()
  // A cursor ahead of the clock window came from before the window existed (see
  // src/lib/sync-server.ts): ignore it, so that device pulls everything once.
  const last_synced_hlc = parsed.data.last_synced_hlc && !isTooFarAhead(parsed.data.last_synced_hlc, nowMs)
    ? parsed.data.last_synced_hlc
    : undefined

  // Authorization: every op must claim this user
  for (const op of parsed.data.new_ops) {
    if (op.user_id !== userId) {
      return NextResponse.json({ error: 'op.user_id mismatch' }, { status: 403 })
    }
  }

  // This turn's share of the backlog; the rest stays pending on the client. An
  // op stamped more than a day ahead is held back: not stored and not
  // acknowledged, so its device keeps it and re-sends it until the clock allows.
  const deferred: string[] = []
  const batch = parsed.data.new_ops.slice(0, MAX_OPS_PER_SYNC).filter(op => {
    if (!isTooFarAhead(op.hlc, nowMs)) return true
    deferred.push(op.id)
    return false
  })
  if (deferred.length) console.warn('[sync] held back ops stamped more than a day ahead', deferred.length)

  try {
  const { env } = getCloudflareContext()
  // The public demo shares one user among every visitor: anything one stored,
  // all the others would pull (the same reason its ingest is off). Visitors'
  // edits stay in their own browser; the ops are acknowledged so their device
  // stops re-sending them, and the demo's seed still comes down.
  const readOnly = isDemoMode(env as { DEMO_MODE?: string })
  const d1 = (env as { DB: D1Database }).DB
  const db = createDb(d1)

  type OpLogRow = { id: string; hlc: string; applied_at: number; device_id: string; user_id: string; entity_kind: string; entity_id: string; op_type: string; payload: string; schema_version: number }

  const rowToOp = (row: OpLogRow): Op => ({
    id: row.id, hlc: row.hlc, device_id: row.device_id, user_id: row.user_id,
    entity_kind: row.entity_kind as Op['entity_kind'], entity_id: row.entity_id,
    op_type: row.op_type as Op['op_type'],
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    schema_version: row.schema_version,
  })

  // 1. Dedup incoming by id. Chunk the `id IN (...)` lookup so a single query
  //    never exceeds Cloudflare D1's hard limit of 100 bound parameters (the
  //    +1 is user_id). A wedged client re-pushes its whole unsynced backlog, so
  //    |new_ops| can far exceed 100 — without chunking that query throws and
  //    500s, and since acks never reach the client, sync stays permanently
  //    wedged (the backlog only grows). 90 leaves headroom under the limit.
  const DEDUP_CHUNK = 90
  const existingIncomingIds = new Set<string>()
  const incomingIds = readOnly ? [] : batch.map(o => o.id)
  for (let i = 0; i < incomingIds.length; i += DEDUP_CHUNK) {
    const batch = incomingIds.slice(i, i + DEDUP_CHUNK)
    const rows = await db.selectFrom('op_log')
      .where('user_id', '=', userId)
      .where('id', 'in', batch)
      .select('id')
      .execute()
    for (const r of rows) existingIncomingIds.add(r.id)
  }
  // An op whose payload can't be right (amount "abc", a currency that isn't a
  // code, a date that isn't one) is never stored, so it can't spread to other
  // devices. It IS acknowledged, or the client would re-send it forever and sync
  // would wedge. Checked after dedup: echoes of ops already stored aren't re-judged.
  const rejected: Array<{ id: string; reason: string }> = []
  const newOps = readOnly ? [] : filterNewOps(batch, existingIncomingIds).filter(op => {
    const reason = validateOpPayload(op)
    if (!reason) return true
    rejected.push({ id: op.id, reason })
    console.warn('[sync] rejected op', op.id, op.entity_kind, reason)
    return false
  })

  // 2. Persist + materialize each genuinely-new op (bounded by |newOps|).
  //    op_log is the source of truth; a materialize (projection) failure is
  //    logged, not fatal — one bad op must never re-wedge sync.
  for (const op of newOps) {
    await db.insertInto('op_log').values({
      id: op.id, user_id: op.user_id, hlc: op.hlc, device_id: op.device_id,
      entity_kind: op.entity_kind, entity_id: op.entity_id, op_type: op.op_type,
      payload: JSON.stringify(op.payload), schema_version: op.schema_version, applied_at: Date.now(),
    }).onConflict(oc => oc.column('id').doNothing()).execute()
    try {
      await materializeRow(db, op, userId)
    } catch (err) {
      console.error('sync materialize failed', op.id, op.entity_kind, (err as Error).message)
    }
  }

  // 3. Pull what the device is missing. Never an op past the clock window, even
  //    one stored before the window existed.
  const ceiling = pullCeiling(nowMs)
  const pullCursor = parsed.data.pull_cursor
  if (pullCursor !== undefined) {
    // By arrival, PULL_PAGE at a time: the rest of the same millisecond first,
    // then everything stored after it. `more_to_pull` asks for another round.
    const { appliedAt, id } = parsePullCursor(pullCursor)
    const sameMs = await db.selectFrom('op_log')
      .where('user_id', '=', userId).where('hlc', '<', ceiling)
      .where('applied_at', '=', appliedAt).where('id', '>', id)
      .orderBy('id', 'asc').limit(PULL_PAGE).selectAll().execute()
    const later = sameMs.length >= PULL_PAGE ? [] : await db.selectFrom('op_log')
      .where('user_id', '=', userId).where('hlc', '<', ceiling)
      .where('applied_at', '>', appliedAt)
      .orderBy('applied_at', 'asc').orderBy('id', 'asc').limit(PULL_PAGE - sameMs.length).selectAll().execute()
    const page = [...sameMs, ...later]
    const last = page[page.length - 1]
    const nextPull = nextPullCursor(last ? encodePullCursor(last.applied_at, last.id) : undefined, pullCursor, nowMs)
    return NextResponse.json({
      // Kept for an older app that reads it; this one pulls by pull_cursor.
      server_hlc: nextCursor(undefined, last_synced_hlc, nowMs),
      pull_cursor: nextPull,
      more_to_pull: page.length >= PULL_PAGE && nextPull > pullCursor,
      // HLC order within the page, so a create is applied before its update.
      new_ops_from_server: orderOpsAfter(page.map(rowToOp)),
      applied_ack: batch.map(o => o.id),
      rejected,
      ...(deferred.length ? { deferred } : {}),
    })
  }

  // An app from before pull_cursor: the HLC pull it was built for.
  let pull = db.selectFrom('op_log').where('user_id', '=', userId).where('hlc', '<', ceiling)
  if (last_synced_hlc) pull = pull.where('hlc', '>', last_synced_hlc)
  const deltaRows = await pull.orderBy('hlc', 'asc').selectAll().execute()
  const opsForClient = orderOpsAfter(deltaRows.map(rowToOp), last_synced_hlc)

  // 4. Cursor = the newest op this response carries (deltaRows is HLC-ascending).
  //    A separate MAX query could see an op inserted after the pull above and move
  //    the cursor past it without it ever being sent. No delta: the cursor stays.
  //    Either way it never passes the server's clock less a few minutes.
  const serverHlc = nextCursor(deltaRows[deltaRows.length - 1]?.hlc, last_synced_hlc, nowMs)

  return NextResponse.json({
    server_hlc: serverHlc,
    new_ops_from_server: opsForClient,
    applied_ack: batch.map(o => o.id),
    rejected,
    ...(deferred.length ? { deferred } : {}),
  })
  } catch (err) {
    // op_log is the source of truth and is written before this point per op; a
    // failure here (e.g. a transient D1 error) must be diagnosable rather than an
    // opaque 500. Log the full stack for `wrangler tail`, return a clean error.
    console.error('[sync] unhandled error:', (err as Error)?.stack ?? String(err))
    return NextResponse.json({ error: 'sync failed' }, { status: 500 })
  }
}
