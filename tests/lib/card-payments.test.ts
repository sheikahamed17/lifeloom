import { describe, it, expect } from 'vitest'
import type { MoneyEntryRow } from '@/lib/dexie'
import { withYourShare, withSettlements, isCardPayment, cardPaymentCredits, owedByPerson, CARD_PAYMENT_ID_PREFIX } from '@/lib/shares'
import { accountBalance, netWorth, netWorthSeries, type AccountLike } from '@/lib/accounts'
import { cardSummary } from '@/lib/card-summary'
import { reviewQueue } from '@/lib/review-queue'

const row = (o: Partial<MoneyEntryRow>): MoneyEntryRow => ({
  id: 'x', user_id: 'u', amount: 0, currency: 'INR', direction: 'out', category_id: null, description: null,
  occurred_at: '2026-11-10T04:30:00.000Z', source: 'manual', receipt_key: null, raw_input: null, recurring_rule_id: null,
  merchant: null, tags: [], account_id: 'bank', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})
const bank: AccountLike = { id: 'bank', name: 'Bank', type: 'asset', opening_balance: 10000000, currency: 'INR', icon: null }
const card: AccountLike = { id: 'card', name: 'Card', type: 'liability', opening_balance: 0, currency: 'INR', icon: null }
const same = (e: MoneyEntryRow) => e.amount

// ₹3,000 of shopping on the card, then the bill paid from the bank through a UPI app.
const shopping = row({ id: 'shop', amount: 300000, account_id: 'card', category_id: 'cat-shop', occurred_at: '2026-11-05T10:00:00.000Z' })
const billPaid = row({ id: 'pay', amount: 300000, account_id: 'bank', merchant: 'CRED Club', source: 'email', pays_account_id: 'card', occurred_at: '2026-11-20T10:00:00.000Z' })
const coffee = row({ id: 'coffee', amount: 20000, account_id: 'bank', category_id: 'cat-food' })

describe('card payments: spend view', () => {
  it('is a card payment only when it names the card it paid', () => {
    expect(isCardPayment(billPaid)).toBe(true)
    expect(isCardPayment(coffee)).toBe(false)
    expect(isCardPayment(row({ pays_account_id: null }))).toBe(false)
  })

  it('stops being one when a later edit breaks it, instead of the money vanishing', () => {
    // Moved onto the card it paid: an ordinary card spend again.
    expect(isCardPayment({ ...billPaid, account_id: 'card' })).toBe(false)
    expect(withYourShare([{ ...billPaid, account_id: 'card' }], []).map(e => e.id)).toEqual(['pay'])
    // Flipped to money in: ordinary income again, and no credit on the card.
    expect(isCardPayment({ ...billPaid, direction: 'in' })).toBe(false)
    expect(cardPaymentCredits([{ ...billPaid, direction: 'in' }])).toEqual([])
    // Tagged as a repayment too: the repayment wins, the card isn't credited.
    expect(cardPaymentCredits([{ ...billPaid, settles_person_id: 'p1' }])).toEqual([])
  })

  it('never lets a share on a card payment count as owed to you', () => {
    const share = { id: 's1', money_entry_id: 'pay', person_id: 'p1', amount: 100000, settled_at: null, settled_account_id: null, note: null, deleted_at: null }
    expect(owedByPerson([billPaid], [share], [{ id: 'p1', name: 'Arun' }])).toEqual([])
  })

  it('leaves the bill payment out of spending, so the shopping counts once', () => {
    const spend = withYourShare([shopping, billPaid, coffee], [])
    expect(spend.map(e => e.id)).toEqual(['shop', 'coffee'])
  })
})

describe('card payments: ledger view', () => {
  it('adds one credit into the card per live payment', () => {
    const credits = cardPaymentCredits([shopping, billPaid, coffee, row({ id: 'gone', pays_account_id: 'card', deleted_at: '2026-11-21T00:00:00.000Z' })])
    expect(credits).toHaveLength(1)
    expect(credits[0]).toMatchObject({ id: CARD_PAYMENT_ID_PREFIX + 'pay', account_id: 'card', direction: 'in', amount: 300000, occurred_at: billPaid.occurred_at })
    // Only what the ledger needs: nothing that could make it look like an import, a recurring entry or a repayment.
    expect(credits[0]).toMatchObject({ source: 'manual', merchant: null, raw_input: null, recurring_rule_id: null, category_id: null })
    expect(credits[0].pays_account_id).toBeUndefined()
  })

  it('lowers the bank and what the card owes by the same amount', () => {
    const ledger = withSettlements([shopping, billPaid, coffee], [])
    expect(accountBalance(bank, ledger, [], same)).toBe(10000000 - 300000 - 20000)
    expect(accountBalance(card, ledger, [], same)).toBe(0)   // ₹3,000 spent, ₹3,000 paid
  })

  it('leaves net worth unchanged by the payment itself', () => {
    const before = netWorth([bank, card], withSettlements([shopping, coffee], []), [], same, b => b).net
    const after = netWorth([bank, card], withSettlements([shopping, billPaid, coffee], []), [], same, b => b).net
    expect(after).toBe(before)
    const ledger = withSettlements([shopping, billPaid, coffee], [])
    const [point] = netWorthSeries(after, ledger, new Set(['bank', 'card']), [{ from: '2026-11-15T00:00:00.000Z', to: '2026-11-15T00:00:00.000Z', label: 'mid' }], same)
    expect(point.net).toBe(after)   // rolling back past the payment moves both sides
  })

  it('a payment from no account still lowers the card', () => {
    const ledger = withSettlements([shopping, { ...billPaid, account_id: null }], [])
    expect(accountBalance(card, ledger, [], same)).toBe(0)
  })
})

describe('card payments: Cards & debts', () => {
  it('lists a marked payment as a recent payment to the card', () => {
    const s = cardSummary(card, withSettlements([shopping, billPaid], []), [], '2026-11-25T00:00:00.000Z', 'Asia/Kolkata', same)
    expect(s.owed).toBe(0)
    expect(s.monthSpend).toBe(300000)
    expect(s.recentPayments).toEqual([{ id: 'pay', amount: 300000, occurred_at: billPaid.occurred_at }])
  })

  it('merges transfers and marked payments, newest first', () => {
    const transfer = { id: 't1', from_account_id: 'bank', to_account_id: 'card', amount: 100000, currency: 'INR', occurred_at: '2026-11-22T00:00:00.000Z' }
    const s = cardSummary(card, withSettlements([shopping, billPaid], []), [transfer], '2026-11-25T00:00:00.000Z', 'Asia/Kolkata', same)
    expect(s.recentPayments.map(p => p.id)).toEqual(['t1', 'pay'])
  })
})

describe('card payments: Needs you', () => {
  it('no longer asks for a category once it is marked as a card payment', () => {
    const unmarked = { ...billPaid, pays_account_id: null }
    expect(reviewQueue([unmarked], 2)).toHaveLength(1)
    expect(reviewQueue([billPaid], 2)).toHaveLength(0)
  })
})
