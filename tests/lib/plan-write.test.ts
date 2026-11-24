import { describe, it, expect, vi } from 'vitest'
import type { MoneyEntryRow } from '@/lib/dexie'
import type { PlanCreate } from '@/lib/assistant-plan'
import { PLAN_WRITE_CHUNK, revertItems, writeItems, type PlanItem, type PlanOp, type PlanWriteIO } from '@/lib/plan-write'

const entry = (o: Partial<MoneyEntryRow> & { id: string }): MoneyEntryRow => ({
  user_id: 'u', amount: 10000, currency: 'INR', direction: 'out', category_id: null, account_id: null,
  merchant: 'SWIGGY', description: null, occurred_at: '2026-11-20T10:00:00.000Z', source: 'email', tags: [],
  receipt_r2_key: null, raw_input: null, recurring_id: null, settles_person_id: null, field_hlcs: {},
  created_at: '', updated_at: '', deleted_at: null,
  ...o,
} as MoneyEntryRow)

const share = (id: string, entryId: string, amount = 5000): PlanCreate => ({
  kind: 'expense_share', entityId: id,
  payload: { money_entry_id: entryId, person_id: 'p-priya', amount, settled_at: null, settled_account_id: null, note: null },
})
const task = (id: string): PlanCreate => ({
  kind: 'task', entityId: id,
  payload: { title: 'Ask Priya', due_at: null, priority: 'medium', completed_at: null, source: 'manual', raw_input: null, tags: [] },
})

/** An in-memory IO: entries by id, created rows by id, every op recorded. */
function fakeIO(entries: MoneyEntryRow[], over: Partial<PlanWriteIO> = {}) {
  const rows = new Map(entries.map(e => [e.id, e]))
  const created = new Map<string, { deleted_at?: string | null; settled_at?: string | null; field_hlcs?: Record<string, string> }>()
  const ops: PlanOp[] = []
  const sync = vi.fn(async () => {})
  const io: PlanWriteIO = {
    getEntry: async id => rows.get(id),
    sharesOn: async () => [],
    getPerson: async () => ({ deleted_at: null }),
    getCreated: async c => created.get(c.entityId),
    write: async op => {
      ops.push(op)
      if (op.entity_kind === 'money') rows.set(op.entity_id, { ...rows.get(op.entity_id)!, ...op.payload } as MoneyEntryRow)
      else if (op.op_type === 'create') created.set(op.entity_id, { deleted_at: null, field_hlcs: { a: 'h1', b: 'h1' } })
      else if (op.op_type === 'delete') created.set(op.entity_id, { deleted_at: 'now' })
    },
    sync,
    ...over,
  }
  return { io, ops, sync, rows, created }
}

describe('writeItems / revertItems (plan Do it and Undo)', () => {
  it('writes changes and creates, syncs, and undo puts everything back', async () => {
    const { io, ops, sync, rows, created } = fakeIO([entry({ id: 'e1' })])
    const items: PlanItem[] = [
      { type: 'change', c: { entryId: 'e1', field: 'category_id', from: null, to: 'c-food' } },
      { type: 'create', c: share('sh1', 'e1') },
      { type: 'create', c: task('t1') },
    ]
    const applied: PlanItem[] = []
    expect(await writeItems(io, items, applied)).toEqual({ skipped: 0, stopped: false })
    expect(applied).toHaveLength(3)
    expect(ops.map(o => `${o.entity_kind}:${o.op_type}`)).toEqual(['money:update', 'expense_share:create', 'task:create'])
    expect(sync).toHaveBeenCalledTimes(1)
    expect(rows.get('e1')!.category_id).toBe('c-food')

    await revertItems(io, applied)
    expect(ops.slice(3).map(o => `${o.entity_kind}:${o.op_type}`)).toEqual(['task:delete', 'expense_share:delete', 'money:update'])
    expect(rows.get('e1')!.category_id).toBeNull()
    expect(created.get('t1')!.deleted_at).toBe('now')
  })

  it('skips what no longer applies: a deleted entry, a share with no room left', async () => {
    const { io, ops, sync } = fakeIO([entry({ id: 'e1', deleted_at: 'x' }), entry({ id: 'e2' })], {
      sharesOn: async () => [{ person_id: 'p-arun', amount: 9000, deleted_at: null }],
    })
    const applied: PlanItem[] = []
    const out = await writeItems(io, [
      { type: 'change', c: { entryId: 'e1', field: 'category_id', from: null, to: 'c-food' } },
      { type: 'create', c: share('sh1', 'e2') },   // 9000 + 5000 > 10000
    ], applied)
    expect(out).toEqual({ skipped: 2, stopped: false })
    expect(applied).toEqual([])
    expect(ops).toEqual([])
    expect(sync).not.toHaveBeenCalled()
  })

  it('syncs after every 50, and stops at a failed sync, keeping what was written', async () => {
    const entries = Array.from({ length: PLAN_WRITE_CHUNK + 10 }, (_, i) => entry({ id: `e${i}` }))
    const sync = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'))
    const { io } = fakeIO(entries, { sync })
    const items: PlanItem[] = entries.map(e => ({ type: 'change', c: { entryId: e.id, field: 'category_id', from: null, to: 'c-food' } }))
    const applied: PlanItem[] = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await writeItems(io, items, applied)).toEqual({ skipped: 0, stopped: false })   // the last chunk's sync failed, nothing left after it
    expect(applied).toHaveLength(PLAN_WRITE_CHUNK + 10)
    expect(sync).toHaveBeenCalledTimes(2)

    const sync2 = vi.fn().mockRejectedValueOnce(new Error('offline'))
    const { io: io2 } = fakeIO(entries, { sync: sync2 })
    const applied2: PlanItem[] = []
    expect(await writeItems(io2, items, applied2)).toEqual({ skipped: 0, stopped: true })
    expect(applied2).toHaveLength(PLAN_WRITE_CHUNK)
  })

  it('a write that throws part way leaves what was written in `applied`, so it can still be undone', async () => {
    let n = 0
    const { io } = fakeIO([entry({ id: 'e1' }), entry({ id: 'e2' })])
    const write = io.write
    io.write = async op => { if (++n === 2) throw new Error('disk full'); await write(op) }
    const applied: PlanItem[] = []
    await expect(writeItems(io, [
      { type: 'change', c: { entryId: 'e1', field: 'category_id', from: null, to: 'c-food' } },
      { type: 'change', c: { entryId: 'e2', field: 'category_id', from: null, to: 'c-food' } },
    ], applied)).rejects.toThrow('disk full')
    expect(applied.map(a => a.type === 'change' && a.c.entryId)).toEqual(['e1'])
  })

  it('undo leaves a created record that was edited since, and an entry changed again', async () => {
    const { io, ops, rows, created } = fakeIO([entry({ id: 'e1' })])
    const applied: PlanItem[] = []
    await writeItems(io, [
      { type: 'change', c: { entryId: 'e1', field: 'category_id', from: null, to: 'c-food' } },
      { type: 'create', c: task('t1') },
    ], applied)
    created.set('t1', { deleted_at: null, field_hlcs: { title: 'h1', completed_at: 'h2' } })   // ticked off since
    rows.set('e1', { ...rows.get('e1')!, category_id: 'c-other' })                              // re-filed since
    const before = ops.length
    await revertItems(io, applied)
    expect(ops.length).toBe(before)
  })
})
