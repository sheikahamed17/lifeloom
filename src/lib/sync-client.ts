import { db } from '@/lib/dexie'
import { applyOp } from '@/lib/op-log'
import { createHlc, mergeRemoteHlc, parseHlc, serializeHlc, tickBase, tickHlc } from '@/lib/hlc'
import type { Op } from '@/types/ops'

function newDeviceId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12)
}

const SCHEMA_VERSION = 1

export async function getDeviceId(): Promise<string> {
  const row = await db.sync_meta.get('device_id')
  if (row) return row.value
  // Get-or-create inside one rw transaction: on a fresh browser the page and
  // the app-wide background sync both ask at once, and only one id may win.
  return db.transaction('rw', db.sync_meta, async () => {
    const again = await db.sync_meta.get('device_id')
    if (again) return again.value
    const id = newDeviceId()
    await db.sync_meta.put({ key: 'device_id', value: id })
    return id
  })
}

async function readLocalHlc(deviceId: string) {
  const row = await db.sync_meta.get('local_hlc')
  if (row) return parseHlc(row.value)
  return createHlc(deviceId, Date.now())
}

async function writeLocalHlc(hlcStr: string) {
  await db.sync_meta.put({ key: 'local_hlc', value: hlcStr })
}

export async function generateOp(input: {
  entity_kind: Op['entity_kind']
  entity_id: string
  op_type: Op['op_type']
  payload: Record<string, unknown>
  user_id: string
}): Promise<Op> {
  const deviceId = await getDeviceId()
  // Read, tick and write in one rw transaction: two edits at once (two tabs, or
  // a background job beside the user) could otherwise both read the same value
  // and stamp two ops with the same HLC, and the second edit would be dropped.
  const next = await db.transaction('rw', db.sync_meta, async () => {
    const now = Date.now()
    const ticked = tickHlc(tickBase(await readLocalHlc(deviceId), now), now)
    await writeLocalHlc(serializeHlc(ticked))
    return ticked
  })

  return {
    id: crypto.randomUUID(),
    hlc: serializeHlc(next),
    device_id: deviceId,
    user_id: input.user_id,
    entity_kind: input.entity_kind,
    entity_id: input.entity_id,
    op_type: input.op_type,
    payload: input.payload,
    schema_version: SCHEMA_VERSION,
  }
}

/**
 * Apply `op` to the local store. True when it was new here; false when this device
 * already had it. A new op goes into the outbox to be sent, unless it came from
 * the server (`fromServer`), which already has it.
 */
export async function applyLocalOp(op: Op, opts: { fromServer?: boolean } = {}): Promise<boolean> {
  if (await db.op_log.get(op.id)) return false   // fast path: already applied

  let added = false
  await db.transaction(
    'rw',
    [db.op_log, db.outbox, db.widgets, db.money_entries, db.recurring_rules, db.categories, db.tasks, db.insights, db.learning_entries, db.note_entries, db.budgets, db.accounts, db.goals, db.transfers, db.habits, db.habit_logs, db.journal_entries, db.projects, db.people, db.expense_shares],
    async () => {
      // Re-check INSIDE the rw transaction: two syncs can receive the same server
      // op at once, and Dexie serialises rw transactions on op_log, so only the
      // first applies it (the check above alone raced into a ConstraintError).
      if (await db.op_log.get(op.id)) return
      await db.op_log.add(op)
      if (!opts.fromServer) await db.outbox.put({ id: op.id, hlc: op.hlc })
      added = true

      switch (op.entity_kind) {
        case 'widget': {
          const current = await db.widgets.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.widgets.put(next as never)
          return
        }
        case 'money': {
          const current = await db.money_entries.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.money_entries.put(next as never)
          return
        }
        case 'recurring': {
          const current = await db.recurring_rules.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.recurring_rules.put(next as never)
          return
        }
        case 'category': {
          const current = await db.categories.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.categories.put(next as never)
          return
        }
        case 'task': {
          const current = await db.tasks.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.tasks.put(next as never)
          return
        }
        case 'insight': {
          const current = await db.insights.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.insights.put(next as never)
          return
        }
        case 'learning': {
          const current = await db.learning_entries.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.learning_entries.put(next as never)
          return
        }
        case 'note': {
          const current = await db.note_entries.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.note_entries.put(next as never)
          return
        }
        case 'budget': {
          const current = await db.budgets.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.budgets.put(next as never)
          return
        }
        case 'account': {
          const current = await db.accounts.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.accounts.put(next as never)
          return
        }
        case 'goal': {
          const current = await db.goals.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.goals.put(next as never)
          return
        }
        case 'transfer': {
          const current = await db.transfers.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.transfers.put(next as never)
          return
        }
        case 'project': {
          const current = await db.projects.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.projects.put(next as never)
          return
        }
        case 'habit': {
          const current = await db.habits.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.habits.put(next as never)
          return
        }
        case 'habit_log': {
          const current = await db.habit_logs.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.habit_logs.put(next as never)
          return
        }
        case 'journal': {
          const current = await db.journal_entries.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.journal_entries.put(next as never)
          return
        }
        case 'person': {
          const current = await db.people.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.people.put(next as never)
          return
        }
        case 'expense_share': {
          const current = await db.expense_shares.get(op.entity_id)
          const next = applyOp(current as never, op)
          await db.expense_shares.put(next as never)
          return
        }
      }
    },
  )
  return added
}

/**
 * Move this device's clock past the newest op it pulled (the receive step of a
 * hybrid logical clock). Without it, an edit made here soon after pulling a
 * change from a device whose clock runs ahead got a lower HLC than that change
 * and lost to it: the edit was silently dropped here and everywhere else.
 */
async function mergePulledClock(ops: Op[]) {
  if (!ops.length) return
  const newest = ops.reduce((max, o) => (o.hlc > max ? o.hlc : max), ops[0].hlc)
  const deviceId = await getDeviceId()
  await db.transaction('rw', db.sync_meta, async () => {
    const local = await readLocalHlc(deviceId)
    const merged = mergeRemoteHlc(local, parseHlc(newest), Date.now())
    if (merged !== local) await writeLocalHlc(serializeHlc(merged))
  })
}

/** How many ops this device still has to send. */
export async function countPendingOps(): Promise<number> {
  return db.outbox.count()
}

/**
 * Ops made here that the server hasn't acknowledged, oldest first (HLC order, so
 * the server and every device see a create before its update), at most `limit`.
 * Reads only the outbox, never the whole op log.
 */
export async function getPendingOps(limit = Infinity): Promise<Op[]> {
  const rows = await (Number.isFinite(limit) ? db.outbox.orderBy('hlc').limit(limit) : db.outbox.orderBy('hlc')).toArray()
  const ops = await db.op_log.bulkGet(rows.map(r => r.id))
  // An outbox entry whose op is gone (the log was cleared) has nothing to send.
  const missing = rows.filter((_, i) => !ops[i]).map(r => r.id)
  if (missing.length) await db.outbox.bulkDelete(missing)
  return ops.filter((o): o is Op => !!o)
}

async function markSynced(opIds: string[]) {
  if (opIds.length) await db.outbox.bulkDelete(opIds)
}

/**
 * Ops the server refused (values that can't be right). They stay on this device
 * only; keep the last 50 with their reasons so the gap is diagnosable instead of
 * silent (Settings › Data can surface `sync_meta.rejected_ops`). Pulled ops this
 * device couldn't apply go to `sync_meta.skipped_ops` the same way.
 */
async function recordRejected(rejected: Array<{ id: string; reason: string }>, key: 'rejected_ops' | 'skipped_ops' = 'rejected_ops') {
  for (const r of rejected) console.warn(key === 'rejected_ops' ? '[sync] server refused op' : '[sync] skipped an op that could not be applied', r.id, r.reason)
  await db.transaction('rw', db.sync_meta, async () => {
    const existing = (await db.sync_meta.get(key))?.value
    // A skipped op is pulled again while it's inside the cursor's overlap: keep one entry per op.
    const list: Array<{ id: string; reason: string; at: string }> = (existing ? JSON.parse(existing) as Array<{ id: string; reason: string; at: string }> : [])
      .filter(e => !rejected.some(r => r.id === e.id))
    const at = new Date().toISOString()
    for (const r of rejected) list.push({ ...r, at })
    await db.sync_meta.put({ key, value: JSON.stringify(list.slice(-50)) })
  })
}

async function readLastSyncedHlc(): Promise<string | undefined> {
  return (await db.sync_meta.get('last_synced_hlc'))?.value
}

async function writeLastSyncedHlc(hlc: string) {
  await db.sync_meta.put({ key: 'last_synced_hlc', value: hlc })
}

// Where this device is in the server's arrival order (src/lib/sync-server.ts).
// A device updating from the HLC cursor has none yet, so it pulls its whole
// history once, a page at a time: ops it already has are skipped by id, and ops
// the old cursor had skipped (another device's offline edits) arrive at last.
const PULL_CURSOR_KEY = 'pull_cursor'
const PULL_START = '0000000000000000~'

async function readPullCursor(): Promise<string> {
  return (await db.sync_meta.get(PULL_CURSOR_KEY))?.value ?? PULL_START
}

async function writePullCursor(cursor: string) {
  await db.sync_meta.put({ key: PULL_CURSOR_KEY, value: cursor })
}

// Ops sent per request (the server handles at most 50 per request too, the
// batch size this codebase treats as safe for D1). A bigger backlog goes over in
// turns, up to SYNC_MAX_ROUNDS per call; the next sync carries on from there.
const SYNC_BATCH = 50
const SYNC_MAX_ROUNDS = 20

export async function pushPullOnce(input: { userId: string }): Promise<{ applied: number; received: number }> {
  let applied = 0
  let received = 0
  for (let round = 0; round < SYNC_MAX_ROUNDS; round++) {
    const r = await pushPullRound(input)
    applied += r.applied
    received += r.received
    if (!r.more) break
  }
  return { applied, received }
}

async function pushPullRound(_input: { userId: string }): Promise<{ applied: number; received: number; more: boolean }> {
  const deviceId = await getDeviceId()
  // One more than a batch: enough to know whether another round is needed.
  const nextOps = await getPendingOps(SYNC_BATCH + 1)
  const pending = nextOps.slice(0, SYNC_BATCH)
  const lastSyncedHlc = await readLastSyncedHlc()
  const pullCursor = await readPullCursor()

  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: deviceId,
      last_synced_hlc: lastSyncedHlc,
      pull_cursor: pullCursor,
      new_ops: pending,
    }),
  })

  if (!res.ok) {
    throw new Error(`sync failed: ${res.status} ${await res.text()}`)
  }

  const body = await res.json() as {
    server_hlc: string
    pull_cursor?: string
    more_to_pull?: boolean
    new_ops_from_server: Op[]
    applied_ack: string[]
    rejected?: Array<{ id: string; reason: string }>
  }

  // Apply server ops locally. One that can't be applied is skipped and recorded:
  // throwing here would skip the cursor write below, so every retry would pull
  // the same op and fail again, and this device would never sync again.
  // `received` counts only ops new to this device: the server re-sends the last
  // few minutes every time (src/lib/sync-server.ts), and background sync keeps
  // pulling until a round receives nothing.
  const skipped: Array<{ id: string; reason: string }> = []
  let received = 0
  for (const op of body.new_ops_from_server) {
    try {
      if (await applyLocalOp(op, { fromServer: true })) received++
    } catch (err) {
      skipped.push({ id: op.id, reason: `could not apply: ${(err as Error)?.message ?? String(err)}` })
    }
  }
  if (skipped.length) await recordRejected(skipped, 'skipped_ops')
  await mergePulledClock(body.new_ops_from_server)

  // Acknowledged ops leave the outbox. Pulled ops never entered it (fromServer
  // above); removing them too covers one this device had also queued itself.
  await markSynced([...body.applied_ack, ...body.new_ops_from_server.map(o => o.id)])
  if (body.rejected?.length) await recordRejected(body.rejected)
  await writeLastSyncedHlc(body.server_hlc)
  if (body.pull_cursor) await writePullCursor(body.pull_cursor)

  // Another round only if this one made progress and more is waiting: more to
  // push, or a full page pulled with more behind it.
  const more = (nextOps.length > pending.length && body.applied_ack.length > 0) || body.more_to_pull === true
  return { applied: body.applied_ack.length, received, more }
}
