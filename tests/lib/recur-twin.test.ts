import { describe, it, expect } from 'vitest'
import { pickTwin, twinWindow, fillFromAlert, fillFromRule, type TwinLike } from '@/lib/recur-twin'

const emi = (o: Partial<TwinLike>): TwinLike => ({ id: 'x', amount: 1000000, currency: 'INR', direction: 'out', occurred_at: '2026-12-05T06:30:00.000Z', account_id: 'bank', ...o })
const alert = { amount: 1000000, currency: 'INR', direction: 'out' as const, occurred_at: '2026-12-05T09:12:00.000Z', account_id: 'bank' }

describe('pickTwin', () => {
  it('finds the same payment recorded the other way', () => {
    expect(pickTwin([emi({ id: 'sched' })], alert)?.id).toBe('sched')
  })

  it('needs the same amount, direction and currency', () => {
    expect(pickTwin([emi({ amount: 1000100 })], alert)).toBeNull()
    expect(pickTwin([emi({ direction: 'in' })], alert)).toBeNull()
    expect(pickTwin([emi({ currency: 'USD' })], alert)).toBeNull()
  })

  it('needs the same account, unless one of them has none', () => {
    expect(pickTwin([emi({ account_id: 'other' })], alert)).toBeNull()
    expect(pickTwin([emi({ id: 'none', account_id: null })], alert)?.id).toBe('none')
    expect(pickTwin([emi({ id: 'sched' })], { ...alert, account_id: null })?.id).toBe('sched')
  })

  it('only within 3 days, and the closest wins', () => {
    expect(pickTwin([emi({ occurred_at: '2026-12-01T06:30:00.000Z' })], alert)).toBeNull()
    const near = emi({ id: 'near', occurred_at: '2026-12-04T06:30:00.000Z' })
    const nearer = emi({ id: 'nearer', occurred_at: '2026-12-05T06:30:00.000Z' })
    expect(pickTwin([near, nearer], alert)?.id).toBe('nearer')
  })

  it('never a deleted entry', () => {
    expect(pickTwin([emi({ deleted_at: '2026-12-05T10:00:00.000Z' })], alert)).toBeNull()
  })
})

describe('twinWindow', () => {
  it('spans 3 days either side', () => {
    expect(twinWindow('2026-12-05T06:30:00.000Z')).toEqual({ from: '2026-12-02T06:30:00.000Z', to: '2026-12-08T06:30:00.000Z' })
  })
})

describe('fillFromAlert', () => {
  it('takes the alert text, and fills gaps without overwriting what the rule set or moving its date', () => {
    expect(fillFromAlert({ account_id: null, merchant: null, category_id: null }, { raw_input: 'Rs 10,000 debited…', merchant: 'BIKE FINANCE', account_id: 'bank', category_id: 'cat-emi' }))
      .toEqual({ raw_input: 'Rs 10,000 debited…', merchant: 'BIKE FINANCE', account_id: 'bank', category_id: 'cat-emi' })
    expect(fillFromAlert({ account_id: 'bank', merchant: 'Bike EMI', category_id: 'cat-emi' }, { raw_input: 't', merchant: 'X', account_id: 'other', category_id: 'cat-x' }))
      .toEqual({ raw_input: 't' })
  })
})

describe('fillFromRule', () => {
  it('links the imported entry to the rule and files it, filling only gaps', () => {
    const rule = { id: 'r1', category_id: 'cat-emi', account_id: 'bank', repays_loan_id: 'loan', description: 'Bike EMI' }
    expect(fillFromRule({ category_id: null, account_id: null, repays_loan_id: null, description: null }, rule))
      .toEqual({ recurring_rule_id: 'r1', category_id: 'cat-emi', account_id: 'bank', repays_loan_id: 'loan', description: 'Bike EMI' })
    expect(fillFromRule({ category_id: 'cat-bills', account_id: 'bank', repays_loan_id: null, description: 'mine' }, rule))
      .toEqual({ recurring_rule_id: 'r1', repays_loan_id: 'loan' })
  })
})
