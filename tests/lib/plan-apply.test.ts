import { describe, it, expect } from 'vitest'
import type { MoneyEntryRow } from '@/lib/dexie'
import { canCreate, canUndoCreate, nextWrite, undoWrite } from '@/lib/plan-apply'
import type { PlanChange, PlanCreate } from '@/lib/assistant-plan'

const row = (o: Partial<MoneyEntryRow>): MoneyEntryRow => ({
  id: 'e', user_id: 'u', amount: 100, currency: 'INR', direction: 'out', category_id: null, description: null,
  occurred_at: '2026-11-20T10:00:00.000Z', source: 'email', receipt_key: null, raw_input: null, recurring_rule_id: null,
  merchant: 'SWIGGY', tags: [], account_id: 'acc', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})
const file: PlanChange = { entryId: 'e', field: 'category_id', from: null, to: 'c-food' }
const tag: PlanChange = { entryId: 'e', field: 'tags', from: ['a'], to: ['a', 'work'] }

describe('nextWrite (Do it: write only what still matches the preview)', () => {
  it('writes the previewed value when the entry is as it was', () => {
    expect(nextWrite(file, row({}))).toEqual({ payload: { category_id: 'c-food' }, applied: file })
  })

  it('skips an entry that is gone, deleted, now a repayment, or was changed since the preview', () => {
    expect(nextWrite(file, undefined)).toBeNull()
    expect(nextWrite(file, row({ deleted_at: 'x' }))).toBeNull()
    expect(nextWrite(file, row({ settles_person_id: 'p' }))).toBeNull()
    expect(nextWrite(file, row({ category_id: 'c-groceries' }))).toBeNull()
  })

  it('adds a tag to the CURRENT tags, keeping one added since the preview', () => {
    expect(nextWrite(tag, row({ tags: ['a', 'b'] }))).toEqual({
      payload: { tags: ['a', 'b', 'work'] },
      applied: { entryId: 'e', field: 'tags', from: ['a', 'b'], to: ['a', 'b', 'work'] },
    })
    expect(nextWrite(tag, row({ tags: ['a', 'Work'] }))).toBeNull()   // already there
  })
})

describe('undoWrite (Undo: revert only what still holds the value the plan set)', () => {
  it('puts the old value back', () => {
    expect(undoWrite(file, row({ category_id: 'c-food' }))).toEqual({ category_id: null })
  })

  it('leaves alone an entry deleted or changed again since', () => {
    expect(undoWrite(file, row({ category_id: 'c-food', deleted_at: 'x' }))).toBeNull()
    expect(undoWrite(file, row({ category_id: 'c-other' }))).toBeNull()
    expect(undoWrite(file, undefined)).toBeNull()
  })

  it('removes only the tag it added, keeping tags added after', () => {
    expect(undoWrite(tag, row({ tags: ['a', 'work', 'later'] }))).toEqual({ tags: ['a', 'later'] })
    expect(undoWrite(tag, row({ tags: ['a'] }))).toBeNull()
  })
})

describe('canCreate / canUndoCreate (records a plan adds)', () => {
  const share: PlanCreate = { kind: 'expense_share', entityId: 'sh-new', payload: { money_entry_id: 'e', person_id: 'p-priya', amount: 60, settled_at: null, settled_account_id: null, note: null } }
  const task: PlanCreate = { kind: 'task', entityId: 't-new', payload: { title: 'x', due_at: null, priority: 'medium', completed_at: null, source: 'voice', raw_input: null, tags: [] } }
  const existing = (o: Partial<{ person_id: string; amount: number; deleted_at: string | null }>) =>
    ({ id: 'old', money_entry_id: 'e', person_id: 'p-arun', amount: 20, deleted_at: null, ...o })

  const priya = { deleted_at: null }

  it('a share is written only onto a live spend with room for it, and not twice for one person', () => {
    expect(canCreate(share, row({}), [], priya)).toBe(true)
    expect(canCreate(share, row({}), [existing({})], priya)).toBe(true)                        // 20 + 60 ≤ 100
    expect(canCreate(share, row({}), [existing({ amount: 50 })], priya)).toBe(false)           // 50 + 60 > 100
    expect(canCreate(share, row({}), [existing({ person_id: 'p-priya' })], priya)).toBe(false) // she already owes on it
    expect(canCreate(share, row({}), [existing({ person_id: 'p-priya', deleted_at: 'x' })], priya)).toBe(true)
    expect(canCreate(share, undefined, [], priya)).toBe(false)
    expect(canCreate(share, row({ deleted_at: 'x' }), [], priya)).toBe(false)
    expect(canCreate(share, row({ settles_person_id: 'p' }), [], priya)).toBe(false)
    expect(canCreate(share, row({ direction: 'in' }), [], priya)).toBe(false)
  })

  it('a share is not written for a person deleted since the preview', () => {
    expect(canCreate(share, row({}), [], undefined)).toBe(false)
    expect(canCreate(share, row({}), [], { deleted_at: '2026-11-24T00:00:00.000Z' })).toBe(false)
  })

  it('tasks and notes have nothing to check', () => {
    expect(canCreate(task, undefined, [], undefined)).toBe(true)
  })

  it('undo removes a created record unless it is already gone, or a share was marked paid since', () => {
    expect(canUndoCreate(share, { deleted_at: null, settled_at: null })).toBe(true)
    expect(canUndoCreate(share, { deleted_at: null, settled_at: '2026-11-24T00:00:00.000Z' })).toBe(false)
    expect(canUndoCreate(share, { deleted_at: 'x', settled_at: null })).toBe(false)
    expect(canUndoCreate(task, undefined)).toBe(false)
    expect(canUndoCreate(task, { deleted_at: null })).toBe(true)
  })

  it('undo keeps a created record that was edited since (a newer field HLC)', () => {
    const untouched = { deleted_at: null, field_hlcs: { title: 'h1', due_at: 'h1', completed_at: 'h1' } }
    const ticked = { deleted_at: null, field_hlcs: { title: 'h1', due_at: 'h1', completed_at: 'h2' } }
    expect(canUndoCreate(task, untouched)).toBe(true)
    expect(canUndoCreate(task, ticked)).toBe(false)
    expect(canUndoCreate(share, { deleted_at: null, settled_at: null, field_hlcs: { amount: 'h2', person_id: 'h1' } })).toBe(false)
  })
})
