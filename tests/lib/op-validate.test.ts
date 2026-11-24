import { describe, it, expect } from 'vitest'
import { validateOpPayload, OP_PAYLOAD_MAX_BYTES } from '@/lib/op-validate'
import type { Op } from '@/types/ops'

const op = (entity_kind: Op['entity_kind'], payload: Record<string, unknown>, op_type: Op['op_type'] = 'create'): Op => ({
  id: 'o', hlc: '0000000000000001-000000-d', device_id: 'd', user_id: 'u',
  entity_kind, entity_id: 'e', op_type, payload, schema_version: 1,
})

const money = { amount: 12000, currency: 'INR', direction: 'out', occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }

describe('validateOpPayload — what the audit sent', () => {
  it('accepts a normal money create, a partial update and a delete', () => {
    expect(validateOpPayload(op('money', money))).toBeNull()
    expect(validateOpPayload(op('money', { description: 'chai' }, 'update'))).toBeNull()
    expect(validateOpPayload(op('money', { category_id: null, settles_person_id: null }, 'update'))).toBeNull()
    expect(validateOpPayload(op('money', {}, 'delete'))).toBeNull()
  })

  it('rejects amounts that are negative, fractional, strings, null, unsafe or not finite', () => {
    for (const amount of [-1, 1.5, 'abc', null, 1e308, Number.MAX_SAFE_INTEGER + 1]) {
      expect(validateOpPayload(op('money', { ...money, amount })), String(amount)).toMatch(/amount/)
    }
    expect(validateOpPayload(op('money', { ...money, amount: 0 }))).toBeNull()          // a draft can be 0
    expect(validateOpPayload(op('money', { ...money, amount: 1_000_000_000 }))).toBeNull()
  })

  it('rejects unknown currencies and directions, and dates that are not dates', () => {
    expect(validateOpPayload(op('money', { ...money, currency: 'XYZW' }))).toMatch(/currency/)
    expect(validateOpPayload(op('money', { ...money, currency: 12 }))).toMatch(/currency/)
    expect(validateOpPayload(op('money', { ...money, currency: 'THB' }))).toBeNull()   // imported from abroad
    expect(validateOpPayload(op('money', { ...money, direction: 'sideways' }))).toMatch(/direction/)
    expect(validateOpPayload(op('money', { ...money, occurred_at: 'not-a-date' }))).toMatch(/occurred_at/)
    expect(validateOpPayload(op('money', { ...money, occurred_at: null }))).toMatch(/occurred_at/)
  })

  it('tags must be a list of strings', () => {
    expect(validateOpPayload(op('money', { ...money, tags: 'work' }))).toMatch(/tags/)
    expect(validateOpPayload(op('money', { ...money, tags: [1] }))).toMatch(/tags/)
  })
})

describe('validateOpPayload — other kinds', () => {
  it('opening balances may be negative (liabilities), other money fields may not', () => {
    expect(validateOpPayload(op('account', { name: 'Card', type: 'liability', opening_balance: -500000, currency: 'INR' }))).toBeNull()
    expect(validateOpPayload(op('account', { opening_balance: 'lots' }, 'update'))).toMatch(/opening_balance/)
    expect(validateOpPayload(op('goal', { target_amount: -1 }, 'update'))).toMatch(/target_amount/)
    expect(validateOpPayload(op('expense_share', { amount: -100 }, 'update'))).toMatch(/amount/)
    expect(validateOpPayload(op('transfer', { amount: 2.5 }, 'update'))).toMatch(/amount/)
    expect(validateOpPayload(op('recurring', { interval_count: 0 }, 'update'))).toMatch(/interval_count/)
  })

  it('nullable dates may be null; required ones may not', () => {
    expect(validateOpPayload(op('task', { title: 'x', due_at: null }))).toBeNull()
    expect(validateOpPayload(op('expense_share', { settled_at: null, settled_account_id: null }, 'update'))).toBeNull()
    expect(validateOpPayload(op('task', { due_at: 'tomorrow' }, 'update'))).toMatch(/due_at/)
  })

  it('does not second-guess text lengths (the app decides those)', () => {
    expect(validateOpPayload(op('money', { ...money, description: 'x'.repeat(500) }))).toBeNull()
    expect(validateOpPayload(op('account', { icon: '👨‍👩‍👧‍👦' }, 'update'))).toBeNull()
  })

  it(`rejects a payload over ${OP_PAYLOAD_MAX_BYTES} bytes`, () => {
    expect(validateOpPayload(op('note', { body: 'x'.repeat(OP_PAYLOAD_MAX_BYTES) }, 'update'))).toMatch(/too large/)
  })

  it("accepts a category's always-file merchants as text or null, and nothing else", () => {
    expect(validateOpPayload(op('category', { match_merchants: '["INDBAZAAR"]' }, 'update'))).toBeNull()
    expect(validateOpPayload(op('category', { match_merchants: null }, 'update'))).toBeNull()
    expect(validateOpPayload(op('category', { match_merchants: ['INDBAZAAR'] }, 'update'))).toMatch(/must be text/)
  })

  it('kinds with no numeric rules pass (habit, journal, widget…)', () => {
    expect(validateOpPayload(op('habit', { name: 'Run', schedule: 'daily' }))).toBeNull()
  })
})
