import type { MoneyEntryRow } from '@/lib/dexie'
import type { PlanChange, PlanCreate } from '@/lib/assistant-plan'
import { canCreate, canUndoCreate, nextWrite, undoWrite, type LiveShare } from '@/lib/plan-apply'
import { keepDeleted } from '@/lib/op-log'

/** One thing "Do it" writes: an update to an entry, or a record the plan creates. */
export type PlanItem = { type: 'change'; c: PlanChange } | { type: 'create'; c: PlanCreate }

/** An op the writer asks for; the caller stamps and applies it (generateOp + applyLocalOp). */
export type PlanOp = {
  entity_kind: 'money' | PlanCreate['kind']
  entity_id: string
  op_type: 'create' | 'update' | 'delete'
  payload: Record<string, unknown>
}

/** What the writer reads and writes, passed in so the logic is testable without Dexie. */
export type PlanWriteIO = {
  getEntry: (id: string) => Promise<MoneyEntryRow | undefined>
  sharesOn: (entryId: string) => Promise<LiveShare[]>
  getPerson: (id: string) => Promise<{ deleted_at?: string | null } | undefined>
  /** The local row a created record now has (for undo). */
  getCreated: (c: PlanCreate) => Promise<{ deleted_at?: string | null; settled_at?: string | null; field_hlcs?: Record<string, string> } | undefined>
  write: (op: PlanOp) => Promise<void>
  sync: () => Promise<void>
}

// Ops written before each sync: a batch must never send hundreds of ops in one
// /api/sync request (D1 per-request limits, the 2026-08-05 1102 incident);
// same cap as account-autotag.ts and the server's per-request limit.
export const PLAN_WRITE_CHUNK = 50

/** Writes one item if it still applies (see plan-apply.ts); returns what was written, or null when skipped. */
async function writeItem(io: PlanWriteIO, item: PlanItem): Promise<PlanItem | null> {
  if (item.type === 'change') {
    const w = nextWrite(item.c, await io.getEntry(item.c.entryId))
    if (!w) return null
    // keep_deleted: an entry deleted on another device since this one last pulled stays deleted.
    await io.write({ entity_kind: 'money', entity_id: item.c.entryId, op_type: 'update', payload: keepDeleted(w.payload) })
    return { type: 'change', c: w.applied }
  }
  const c = item.c
  if (c.kind === 'expense_share') {
    const entryId = c.payload.money_entry_id
    if (!canCreate(c, await io.getEntry(entryId), await io.sharesOn(entryId), await io.getPerson(c.payload.person_id))) return null
  }
  await io.write({ entity_kind: c.kind, entity_id: c.entityId, op_type: 'create', payload: c.payload })
  return item
}

/**
 * Writes `items` in chunks of 50, syncing between chunks. Each one is checked
 * against the data as it is now, so nothing deleted or edited since the preview
 * is overwritten. Stops at a failed sync (offline): what was written stays
 * queued. What was actually written is pushed onto `applied` as it happens, so
 * the caller can still undo it if a write throws part way.
 */
export async function writeItems(io: PlanWriteIO, items: PlanItem[], applied: PlanItem[]): Promise<{ skipped: number; stopped: boolean }> {
  let skipped = 0
  for (let i = 0; i < items.length; i += PLAN_WRITE_CHUNK) {
    let inChunk = 0
    for (const item of items.slice(i, i + PLAN_WRITE_CHUNK)) {
      const done = await writeItem(io, item)
      if (!done) { skipped++; continue }
      applied.push(done)
      inChunk++
    }
    if (inChunk === 0) continue
    try { await io.sync() }
    catch (err) { console.error('sync', err); return { skipped, stopped: i + PLAN_WRITE_CHUNK < items.length } }
  }
  return { skipped, stopped: false }
}

/** Reverts what `writeItems` wrote, newest first, skipping anything changed again since. */
export async function revertItems(io: PlanWriteIO, applied: PlanItem[]): Promise<void> {
  const list = [...applied].reverse()
  for (let i = 0; i < list.length; i += PLAN_WRITE_CHUNK) {
    let inChunk = 0
    for (const item of list.slice(i, i + PLAN_WRITE_CHUNK)) {
      if (item.type === 'change') {
        const payload = undoWrite(item.c, await io.getEntry(item.c.entryId))
        if (!payload) continue
        await io.write({ entity_kind: 'money', entity_id: item.c.entryId, op_type: 'update', payload: keepDeleted(payload) })
      } else {
        if (!canUndoCreate(item.c, await io.getCreated(item.c))) continue
        await io.write({ entity_kind: item.c.kind, entity_id: item.c.entityId, op_type: 'delete', payload: {} })
      }
      inChunk++
    }
    if (inChunk === 0) continue
    try { await io.sync() }
    catch (err) { console.error('sync', err); return }
  }
}
