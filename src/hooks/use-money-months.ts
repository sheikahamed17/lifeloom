'use client'

import { useMemo } from 'react'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useAllCategories } from '@/hooks/use-all-categories'
import { makeCategoryResolver } from '@/lib/category-resolve'
import { dayKeyer, makePeriodCalendar, periodKeyer, salaryDays, type PeriodCalendar } from '@/lib/money-period'

export type MoneyMonths = {
  cal: PeriodCalendar
  tz: string
  /** 'YYYY-MM-DD' of an ISO instant in the owner's zone. */
  dayKey: (iso: string) => string
  /** Key ('YYYY-MM') of the money month an ISO instant falls in ('' for a bad date). */
  periodOf: (iso: string) => string
}

/**
 * The owner's money months: calendar months, or payday months when the setting is on
 * (matched to logged salaries, see src/lib/money-period.ts). Callers read the clock
 * themselves (react-hooks/purity) and pass it to `periodOf`.
 */
export function useMoneyMonths(userId: string | undefined): MoneyMonths {
  const { prefs } = useUserPrefs()
  const payday = prefs.payday_month
  const entries = useMoneyEntries(payday ? userId : undefined)
  const categories = useAllCategories(payday ? userId : undefined)

  return useMemo(() => {
    const dayKey = dayKeyer(prefs.tz)
    const days = payday
      ? salaryDays(entries, makeCategoryResolver(categories.map(c => ({ id: c.id, name: c.name, icon: c.icon, kind: c.kind }))), dayKey)
      : []
    const cal = makePeriodCalendar(payday ? 'payday' : 'calendar', days)
    return { cal, tz: prefs.tz, dayKey, periodOf: periodKeyer(cal, prefs.tz) }
  }, [payday, prefs.tz, entries, categories])
}
