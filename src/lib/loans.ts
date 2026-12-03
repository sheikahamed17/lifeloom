import { accountBalance, type AccountLike, type TransferLike } from '@/lib/accounts'
import { remainingPayments } from '@/lib/recurring'
import { dayKeyer, dayStartIso } from '@/lib/money-period'
import type { MoneyEntryRow, RecurringRuleRow } from '@/lib/dexie'

/**
 * Loans and card instalment plans (spec: docs/superpowers/specs/2026-12-03-*).
 *
 * A liability account is a card unless its `liability_kind` is 'loan'. A loan's
 * EMIs are ordinary spending (what the loan bought was never recorded) that also
 * lower what is left on it: each entry names the loan in `repays_loan_id`, usually
 * copied from the recurring rule that makes it. A card instalment plan is just a
 * recurring money rule on the card that ends after N payments: each instalment is
 * spending on the card, settled by the card's bill payment like any other spend.
 */

export const EMI_CATEGORY = 'EMIs'

type Kinded = { type: 'asset' | 'liability'; liability_kind?: 'card' | 'loan' | null }

export function isLoan(a: Kinded): boolean {
  return a.type === 'liability' && a.liability_kind === 'loan'
}

export function isCard(a: Kinded): boolean {
  return a.type === 'liability' && a.liability_kind !== 'loan'
}

/** The ids of the accounts that are loans: the only ones loan EMIs credit in the ledger. */
export function loanIdsOf(accounts: (Kinded & { id: string })[]): Set<string> {
  return new Set(accounts.filter(isLoan).map(a => a.id))
}

/** `loanIdsOf(accounts)` as it will be once `account` takes its new kind (switching to or from a loan moves its EMI credits). */
export function loanIdsWith(accounts: (Kinded & { id: string })[], account: Kinded & { id: string }): Set<string> {
  const ids = loanIdsOf(accounts)
  if (isLoan(account)) ids.add(account.id)
  else ids.delete(account.id)
  return ids
}

export type LoanSummary = {
  owed: number                 // account currency, from accountBalance (opening − delta)
  paymentsLeft: number | null  // across the rules that pay it; null when there is none, or one never ends
  lastDue: string | null       // the last scheduled payment
  monthly: number | null       // what its rules still take each period
  paidOff: boolean
  hasRule: boolean             // some recurring rule pays it
  /** The scheduled payments cover what is left (within 5%), so "ends <month>" is true. */
  coversOwed: boolean
}

/** What is left on a loan, and how many scheduled payments remain, from the rules that pay it. */
export function loanSummary(
  account: AccountLike,
  ledger: MoneyEntryRow[],
  transfers: TransferLike[],
  rules: RecurringRuleRow[],
  toAcct: (e: MoneyEntryRow) => number,
): LoanSummary {
  const owed = accountBalance(account, ledger, transfers, toAcct)
  const paying = rules.filter(r => !r.deleted_at && r.repays_loan_id === account.id)
  let paymentsLeft: number | null = paying.length ? 0 : null
  let lastDue: string | null = null
  let monthly = 0
  for (const r of paying) {
    const rem = remainingPayments(r)
    const same = r.currency === account.currency
    if (!rem) { paymentsLeft = null; if (r.is_active && same) monthly += r.amount; continue }
    if (paymentsLeft !== null) paymentsLeft += rem.left
    if (rem.last && (!lastDue || rem.last > lastDue)) lastDue = rem.last
    if (rem.left > 0 && r.is_active && same) monthly += r.amount
  }
  let scheduled = 0
  for (const r of paying) if (r.currency === account.currency) scheduled += r.amount * (remainingPayments(r)?.left ?? 0)
  return {
    // A loan saved with nothing owed and nothing paying it isn't "paid off", just not set up yet.
    owed, paymentsLeft, lastDue, monthly: monthly > 0 ? monthly : null, paidOff: owed <= 0 && (paying.length > 0 || account.opening_balance > 0),
    hasRule: paying.length > 0,
    coversOwed: paymentsLeft !== null && scheduled >= owed * 0.95,
  }
}

export type InstalmentPlan = { rule: RecurringRuleRow; left: number; lastDue: string }

/** A card's instalment plans: its live money rules that end after a number of payments and still have some left. */
export function instalmentPlans(rules: RecurringRuleRow[], cardId: string): InstalmentPlan[] {
  const out: InstalmentPlan[] = []
  for (const r of rules) {
    // Paused rules aren't shown as plans: nothing is being charged.
    if (r.deleted_at || !r.is_active || r.account_id !== cardId || (r.from_account_id && r.to_account_id) || r.end_condition_kind === 'never') continue
    const rem = remainingPayments(r)
    if (!rem || rem.left === 0 || !rem.last) continue
    out.push({ rule: r, left: rem.left, lastDue: rem.last })
  }
  return out.sort((a, b) => a.rule.next_due_at.localeCompare(b.rule.next_due_at))
}

/**
 * The next date on day `day` of a month, today included, at noon in `tz`; a day
 * past the month's end falls on its last day.
 */
export function nextMonthlyDue(day: number, nowIso: string, tz: string): string {
  const [y, m, d] = dayKeyer(tz)(nowIso).split('-').map(Number)
  const at = (year: number, month0: number) => {
    const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate()
    const key = new Date(Date.UTC(year, month0, Math.min(day, last))).toISOString().slice(0, 10)
    return new Date(Date.parse(dayStartIso(key, tz)) + 12 * 3600 * 1000).toISOString()
  }
  return day >= d ? at(y, m - 1) : at(y, m)
}

/** The recurring rule create payload for a card instalment plan. */
export function instalmentRulePayload(
  plan: { name: string; amount: number; day: number; paymentsLeft: number; card: { id: string; currency: string }; categoryId: string | null },
  nowIso: string,
  tz: string,
) {
  const due = nextMonthlyDue(plan.day, nowIso, tz)
  return {
    amount: plan.amount,
    currency: plan.card.currency,
    direction: 'out' as const,
    category_id: plan.categoryId,
    description: plan.name.trim(),
    period: 'monthly' as const,
    interval_count: 1,
    anchor_at: due,
    next_due_at: due,
    end_condition_kind: 'count' as const,
    end_count: plan.paymentsLeft,
    end_until: null,
    occurrences_so_far: 0,
    is_active: 1 as const,
    account_id: plan.card.id,
    repays_loan_id: null,
  }
}
