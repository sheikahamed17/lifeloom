import { describe, it, expect } from 'vitest'
import type { MoneyEntryRow } from '@/lib/dexie'
import { nextWrite, undoWrite } from '@/lib/plan-apply'
import type { PlanChange } from '@/lib/assistant-plan'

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
