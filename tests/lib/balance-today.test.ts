import { describe, it, expect } from 'vitest'
import type { MoneyEntryRow } from '@/lib/dexie'
import { accountBalance, openingForBalanceToday, type AccountLike } from '@/lib/accounts'
import { withSettlements } from '@/lib/shares'

const row = (o: Partial<MoneyEntryRow>): MoneyEntryRow => ({
  id: 'x', user_id: 'u', amount: 0, currency: 'INR', direction: 'out', category_id: null, description: null,
  occurred_at: '2026-11-10T04:30:00.000Z', source: 'email', receipt_key: null, raw_input: null, recurring_rule_id: null,
  merchant: null, tags: [], account_id: 'card', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})
const card: AccountLike = { id: 'card', name: 'Card', type: 'liability', opening_balance: 0, currency: 'INR', icon: null }
const bank: AccountLike = { id: 'bank', name: 'Bank', type: 'asset', opening_balance: 0, currency: 'INR', icon: null }
const same = (e: MoneyEntryRow) => e.amount

// ₹28,000 of card spends imported, one ₹16,000 bill payment marked; the bank's app says ₹0 is owed now.
const raw = [
  row({ id: 's1', amount: 1800000 }),
  row({ id: 's2', amount: 1000000 }),
  row({ id: 'p1', amount: 1600000, account_id: 'bank', pays_account_id: 'card' }),
]
const ledger = withSettlements(raw, [])

describe('openingForBalanceToday', () => {
  it('makes a card owe exactly what the bank says today', () => {
    const opening = openingForBalanceToday(card, ledger, [], same, 0)
    expect(opening).toBe(-1200000)   // earlier bills paid before tracking, or not marked
    expect(accountBalance({ ...card, opening_balance: opening }, ledger, [], same)).toBe(0)
    const owes = openingForBalanceToday(card, ledger, [], same, 1257500)
    expect(accountBalance({ ...card, opening_balance: owes }, ledger, [], same)).toBe(1257500)
  })

  it('makes a bank account show its balance today', () => {
    const opening = openingForBalanceToday(bank, ledger, [], same, 1806700)
    expect(accountBalance({ ...bank, opening_balance: opening }, ledger, [], same)).toBe(1806700)
  })

  it('later entries move it from there as usual', () => {
    const opening = openingForBalanceToday(card, ledger, [], same, 0)
    const later = withSettlements([...raw, row({ id: 's3', amount: 50000 })], [])
    expect(accountBalance({ ...card, opening_balance: opening }, later, [], same)).toBe(50000)
  })
})

describe('signed amounts for today\'s figure', () => {
  it('reads a minus with either sign, and writes back what it reads', async () => {
    const { parseSignedAmountFor, editableAmount } = await import('@/lib/currency')
    expect(parseSignedAmountFor('-500', 'INR')).toBe(-50000)
    expect(parseSignedAmountFor('−12,516.92', 'INR')).toBe(-1251692)
    expect(parseSignedAmountFor('12,575', 'INR')).toBe(1257500)
    expect(parseSignedAmountFor('abc', 'INR')).toBeNull()
    expect(parseSignedAmountFor(editableAmount(-1251692, 'INR'), 'INR')).toBe(-1251692)
    expect(parseSignedAmountFor(editableAmount(1500, 'JPY'), 'JPY')).toBe(1500)
  })
})

describe('switching to or from a loan', () => {
  it('works the figure out on the ledger the new kind will have', async () => {
    const { loanIdsOf, loanIdsWith } = await import('@/lib/loans')
    const loan = { id: 'loan', name: 'Bike loan', type: 'liability' as const, liability_kind: 'loan' as const, opening_balance: 4000000, currency: 'INR', icon: null }
    const emis = [row({ id: 'e1', amount: 1000000, account_id: 'bank', repays_loan_id: 'loan' })]
    // Loan → card: its EMIs stop crediting it, so the opening must not count them.
    const asCard = { ...loan, liability_kind: null }
    expect(loanIdsWith([loan], asCard).has('loan')).toBe(false)
    const opening = openingForBalanceToday(asCard, withSettlements(emis, [], loanIdsWith([loan], asCard)), [], same, 500000)
    expect(accountBalance(asCard, withSettlements(emis, [], loanIdsOf([asCard])), [], same)).not.toBe(500000)
    expect(accountBalance({ ...asCard, opening_balance: opening }, withSettlements(emis, [], loanIdsOf([asCard])), [], same)).toBe(500000)
    // Card → loan: they start crediting it.
    const back = { ...asCard, liability_kind: 'loan' as const }
    const opening2 = openingForBalanceToday(back, withSettlements(emis, [], loanIdsWith([asCard], back)), [], same, 3000000)
    expect(accountBalance({ ...back, opening_balance: opening2 }, withSettlements(emis, [], loanIdsOf([back])), [], same)).toBe(3000000)
  })
})
