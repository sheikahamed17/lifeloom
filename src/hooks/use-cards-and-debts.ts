'use client'

import { useMemo } from 'react'
import { useAccounts } from '@/hooks/use-accounts'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useExpenseShares } from '@/hooks/use-expense-shares'
import { useRecurringRules } from '@/hooks/use-recurring-rules'
import { useTransfers } from '@/hooks/use-transfers'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useMoneyMonths } from '@/hooks/use-money-months'
import { useFxRates } from '@/hooks/use-fx-rates'
import { withSettlements } from '@/lib/shares'
import { convertViaRates } from '@/lib/fx'
import { SUPPORTED_CURRENCIES } from '@/lib/op-schemas/money'
import { cardSummary } from '@/lib/card-summary'
import { instalmentPlans, isCard, isLoan, limitGroups, loanIdsOf, loanSummary } from '@/lib/loans'
import type { AccountLike } from '@/lib/accounts'
import type { MoneyEntryRow } from '@/lib/dexie'

/**
 * What "Cards & debts" shows: one row per liability (a card's summary and plans, or
 * a loan's), and the credit-limit groups worked out from what each card owes. Shared
 * by the section and by the phone's closed "Budgets, debts and goals" row, so both
 * read the same figures.
 */
export function useCardsAndDebts(userId: string) {
  const accounts = useAccounts(userId)
  const entriesRaw = useMoneyEntries(userId)
  const shares = useExpenseShares(userId)
  const entries = useMemo(() => withSettlements(entriesRaw, shares, loanIdsOf(accounts)), [entriesRaw, shares, accounts])
  const transfers = useTransfers(userId)
  const rules = useRecurringRules(userId)
  const { prefs } = useUserPrefs()
  const { rates } = useFxRates([...SUPPORTED_CURRENCIES])
  const now = useMemo(() => new Date().toISOString(), [])
  const months = useMoneyMonths(userId)

  const liabilities = useMemo(() => accounts.filter(a => a.type === 'liability'), [accounts])

  const toAcct = useMemo(
    () => (entry: MoneyEntryRow, acct: AccountLike) =>
      entry.currency === acct.currency
        ? entry.amount
        : convertViaRates(entry.amount, entry.currency, acct.currency, entry.occurred_at, rates, prefs.fx_overrides ?? {})?.amount ?? 0,
    [rates, prefs.fx_overrides],
  )

  const rows = useMemo(
    () => liabilities.map(acct => {
      const conv = (e: MoneyEntryRow) => toAcct(e, acct)
      return isLoan(acct)
        ? { acct, loan: loanSummary(acct, entries, transfers, rules, conv) }
        : { acct, card: cardSummary(acct, entries, transfers, now, prefs.tz, conv, 5, months.periodOf), plans: instalmentPlans(rules, acct.id) }
    }),
    [liabilities, entries, transfers, rules, now, prefs.tz, toAcct, months.periodOf],
  )

  // Credit limits: one group per card that carries a limit, with the cards sharing it.
  const groups = useMemo(
    () => limitGroups(
      liabilities.filter(isCard),
      new Map(rows.flatMap(r => (r.card ? [[r.acct.id, r.card.owed] as const] : []))),
      rules,
    ),
    [liabilities, rows, rules],
  )

  return { liabilities, rows, groups }
}
