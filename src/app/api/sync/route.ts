import { NextResponse } from 'next/server'
import { z } from '@/lib/z'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { getSession } from '@/lib/auth'
import { createDb } from '@/lib/db'
import { OpSchema, type Op } from '@/types/ops'
import { filterNewOps, orderOpsAfter } from '@/lib/sync-server'
import { materializeRow } from '@/lib/materialize'
import { validateOpPayload } from '@/lib/op-validate'

// Ops handled per request. A bigger backlog is processed in turns: only handled
// ops are acknowledged, and the client re-sends the rest next time (it marks an
// op synced only when acknowledged), so even an older app version that sends its
// whole backlog converges instead of overrunning Worker/D1 limits.
// 50: each new op costs ~3 D1 queries, and 50 is the batch size this codebase
// already treats as safe (the 2026-08-05 1102 incident; account-autotag, plans).
export const MAX_OPS_PER_SYNC = 50

const RequestSchema = z.object({
  device_id: z.string().min(1),
  last_synced_hlc: z.string().optional(),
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

  const body = await req.json().catch(() => null)
  const parsed = RequestSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { last_synced_hlc } = parsed.data

  // Authorization: every op must claim this user
  for (const op of parsed.data.new_ops) {
    if (op.user_id !== userId) {
      return NextResponse.json({ error: 'op.user_id mismatch' }, { status: 403 })
    }
  }

  // This turn's share of the backlog; the rest stays pending on the client.
  const batch = parsed.data.new_ops.slice(0, MAX_OPS_PER_SYNC)

  try {
  const { env } = getCloudflareContext()
  const d1 = (env as { DB: D1Database }).DB
  const db = createDb(d1)

  type OpLogRow = { id: string; hlc: string; device_id: string; user_id: string; entity_kind: string; entity_id: string; op_type: string; payload: string; schema_version: number }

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
  const incomingIds = batch.map(o => o.id)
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
  const newOps = filterNewOps(batch, existingIncomingIds).filter(op => {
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

  // 3. Pull the delta the client is missing (bounded by delta; no cursor = one-time bootstrap).
  let pull = db.selectFrom('op_log').where('user_id', '=', userId)
  if (last_synced_hlc) pull = pull.where('hlc', '>', last_synced_hlc)
  const deltaRows = await pull.orderBy('hlc', 'asc').selectAll().execute()
  const opsForClient = orderOpsAfter(deltaRows.map(rowToOp), last_synced_hlc)

  // 4. Cursor = the newest op this response carries (deltaRows is HLC-ascending).
  //    A separate MAX query could see an op inserted after the pull above and move
  //    the cursor past it without it ever being sent. No delta: the cursor stays.
  const serverHlc = deltaRows.length > 0
    ? deltaRows[deltaRows.length - 1].hlc
    : (last_synced_hlc ?? '0000000000000000-000000-server')

  return NextResponse.json({
    server_hlc: serverHlc,
    new_ops_from_server: opsForClient,
    applied_ack: batch.map(o => o.id),
    rejected,
  })
  } catch (err) {
    // op_log is the source of truth and is written before this point per op; a
    // failure here (e.g. a transient D1 error) must be diagnosable rather than an
    // opaque 500. Log the full stack for `wrangler tail`, return a clean error.
    console.error('[sync] unhandled error:', (err as Error)?.stack ?? String(err))
    return NextResponse.json({ error: 'sync failed' }, { status: 500 })
  }
}
