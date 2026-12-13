import { describe, it, expect } from 'vitest'
import type { MoneyEntryRow, RecurringRuleRow } from '@/lib/dexie'
import { withYourShare, withSettlements, isLoanPayment, liabilityPaymentCredits } from '@/lib/shares'
import { accountBalance, type AccountLike } from '@/lib/accounts'
import { isLoan, isCard, loanIdsOf, loanSummary, instalmentPlans, nextMonthlyDue, instalmentRulePayload, EMI_CATEGORY } from '@/lib/loans'

const row = (o: Partial<MoneyEntryRow>): MoneyEntryRow => ({
  id: 'x', user_id: 'u', amount: 0, currency: 'INR', direction: 'out', category_id: null, description: null,
  occurred_at: '2026-12-05T06:30:00.000Z', source: 'recurring', receipt_key: null, raw_input: null, recurring_rule_id: null,
  merchant: null, tags: [], account_id: 'bank', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})
const rule = (o: Partial<RecurringRuleRow>): RecurringRuleRow => ({
  id: 'r', user_id: 'u', amount: 0, currency: 'INR', direction: 'out', category_id: null, description: null,
  period: 'monthly', interval_count: 1, anchor_at: '2026-11-05T06:30:00.000Z', next_due_at: '2026-12-05T06:30:00.000Z',
  end_condition_kind: 'never', end_until: null, end_count: null, occurrences_so_far: 0, is_active: 1,
  field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})
const same = (e: MoneyEntryRow) => e.amount
const bank: AccountLike = { id: 'bank', name: 'Bank', type: 'asset', opening_balance: 10000000, currency: 'INR', icon: null }
// A bike loan with 4 EMIs of ₹10,000 left when tracking started.
const loan = { id: 'loan', name: 'Bike loan', type: 'liability' as const, liability_kind: 'loan' as const, opening_balance: 4000000, currency: 'INR', icon: null }
const card = { id: 'card', name: 'Card', type: 'liability' as const, liability_kind: null, opening_balance: 0, currency: 'INR', icon: null }

const LOANS = new Set(['loan'])
const emi = row({ id: 'emi-1', amount: 1000000, category_id: 'cat-emi', repays_loan_id: 'loan', recurring_rule_id: 'r-bike' })
const bikeRule = rule({ id: 'r-bike', amount: 1000000, account_id: 'bank', repays_loan_id: 'loan', end_condition_kind: 'count', end_count: 4, occurrences_so_far: 1, next_due_at: '2027-01-05T06:30:00.000Z' })

describe('account kinds', () => {
  it('a liability is a card unless marked as a loan', () => {
    expect(isLoan(loan)).toBe(true)
    expect(isCard(loan)).toBe(false)
    expect(isCard(card)).toBe(true)
    expect(isCard({ type: 'asset' })).toBe(false)
  })
})

describe('loan EMIs', () => {
  it('count as spending (the thing the loan bought was never recorded)', () => {
    expect(isLoanPayment(emi)).toBe(true)
    expect(withYourShare([emi], []).map(e => e.id)).toEqual(['emi-1'])
  })

  it('lower the bank and what is left on the loan', () => {
    const ledger = withSettlements([emi], [], LOANS)
    expect(accountBalance(bank, ledger, [], same)).toBe(10000000 - 1000000)
    expect(accountBalance(loan, ledger, [], same)).toBe(3000000)
  })

  it('credit the loan once, and only while they are a valid payment', () => {
    expect(liabilityPaymentCredits([emi], LOANS)).toHaveLength(1)
    expect(liabilityPaymentCredits([{ ...emi, account_id: 'loan' }], LOANS)).toEqual([])
    expect(liabilityPaymentCredits([{ ...emi, direction: 'in' }], LOANS)).toEqual([])
    expect(liabilityPaymentCredits([{ ...emi, deleted_at: '2026-12-06T00:00:00.000Z' }], LOANS)).toEqual([])
    // A card bill payment wins if both are somehow set: one credit, to the card.
    const both = liabilityPaymentCredits([{ ...emi, pays_account_id: 'card' }], LOANS)
    expect(both.map(c => c.account_id)).toEqual(['card'])
  })
})

describe('a loan switched to a card or a bank account', () => {
  it('stops being paid down by its EMIs, which stay ordinary spending', () => {
    expect(liabilityPaymentCredits([emi], new Set())).toEqual([])
    const ledger = withSettlements([emi], [], loanIdsOf([{ ...loan, liability_kind: null }]))
    expect(accountBalance({ ...loan, liability_kind: null } as AccountLike, ledger, [], same)).toBe(4000000)
    expect(withYourShare([emi], []).map(e => e.id)).toEqual(['emi-1'])
  })
})

describe('loanSummary', () => {
  it('shows what is left, payments left and the last date from the rule that pays it', () => {
    const s = loanSummary(loan, withSettlements([emi], [], LOANS), [], [bikeRule], same)
    expect(s).toEqual({ owed: 3000000, paymentsLeft: 3, lastDue: '2027-03-05T06:30:00.000Z', monthly: 1000000, paidOff: false, hasRule: true, coversOwed: true })
  })

  it('is paid off once nothing is owed', () => {
    const paid = withSettlements([0, 1, 2, 3].map(i => row({ ...emi, id: `e${i}` })), [], LOANS)
    const s = loanSummary(loan, paid, [], [{ ...bikeRule, occurrences_so_far: 4, is_active: 0 }], same)
    expect(s).toMatchObject({ owed: 0, paymentsLeft: 0, paidOff: true })
  })

  it('a loan with nothing owed and nothing paying it is not shown as paid off', () => {
    expect(loanSummary({ ...loan, opening_balance: 0 }, [], [], [], same).paidOff).toBe(false)
  })

  it('without a rule, shows only what is owed', () => {
    expect(loanSummary(loan, [], [], [], same)).toEqual({ owed: 4000000, paymentsLeft: null, lastDue: null, monthly: null, paidOff: false, hasRule: false, coversOwed: false })
  })

  it('does not claim the loan ends when its scheduled payments fall short of what is left', () => {
    const short = loanSummary(loan, [], [], [{ ...bikeRule, amount: 140000 }], same)
    expect(short).toMatchObject({ paymentsLeft: 3, coversOwed: false })
  })
})

describe('instalment plans on a card', () => {
  const plan = rule({ id: 'r-pods', amount: 200000, description: 'Headphones', account_id: 'card', end_condition_kind: 'count', end_count: 5, next_due_at: '2026-12-13T06:30:00.000Z', anchor_at: '2026-12-13T06:30:00.000Z' })

  it('are the active, ending money rules on that card', () => {
    const others = [
      rule({ id: 'r-sub', account_id: 'card' }),                                       // never ends: a subscription, not a plan
      rule({ id: 'r-bank', account_id: 'bank', end_condition_kind: 'count', end_count: 2 }),
      { ...plan, id: 'r-old', is_active: 0, occurrences_so_far: 5 },                    // finished
      { ...plan, id: 'r-gone', deleted_at: '2026-12-01T00:00:00.000Z' },
    ]
    const plans = instalmentPlans([plan, ...others], 'card')
    expect(plans).toEqual([{ rule: plan, left: 5, lastDue: '2027-04-13T06:30:00.000Z', paused: false }])
    expect(instalmentPlans([{ ...plan, is_active: 0 }], 'card')[0].paused).toBe(true)
  })
})

describe('nextMonthlyDue', () => {
  it('is this month when the day has not passed yet, else next month, at noon in the owner\'s time zone', () => {
    expect(nextMonthlyDue(13, '2026-12-03T10:00:00.000Z', 'Asia/Kolkata')).toBe('2026-12-13T06:30:00.000Z')
    expect(nextMonthlyDue(2, '2026-12-03T10:00:00.000Z', 'Asia/Kolkata')).toBe('2027-01-02T06:30:00.000Z')
  })

  it('today counts', () => {
    expect(nextMonthlyDue(3, '2026-12-03T10:00:00.000Z', 'Asia/Kolkata')).toBe('2026-12-03T06:30:00.000Z')
  })

  it('a day past the month end falls on its last day', () => {
    expect(nextMonthlyDue(31, '2027-02-10T10:00:00.000Z', 'UTC')).toBe('2027-02-28T12:00:00.000Z')
  })
})

describe('instalmentRulePayload', () => {
  it('makes a monthly money rule on the card that ends after the payments left', () => {
    const p = instalmentRulePayload({ name: ' Headphones ', amount: 200000, day: 13, paymentsLeft: 5, card: { id: 'card', currency: 'INR' }, categoryId: 'cat-emi' }, '2026-12-03T10:00:00.000Z', 'Asia/Kolkata')
    expect(p).toEqual({
      amount: 200000, currency: 'INR', direction: 'out', category_id: 'cat-emi', description: 'Headphones',
      period: 'monthly', interval_count: 1, anchor_at: '2026-12-13T06:30:00.000Z', next_due_at: '2026-12-13T06:30:00.000Z',
      end_condition_kind: 'count', end_count: 5, end_until: null, occurrences_so_far: 0, is_active: 1,
      account_id: 'card', repays_loan_id: null, limit_hold: null,
    })
  })

  it('names the category EMIs by default', () => {
    expect(EMI_CATEGORY).toBe('EMIs')
  })
})
