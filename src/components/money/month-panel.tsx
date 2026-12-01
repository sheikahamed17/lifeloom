'use client'

import { useMemo } from 'react'
import { SummaryPanel, PanelStat } from '@/components/shared/summary-panel'
import { DayStrip } from '@/components/money/day-strip'
import { shiftDayKey } from '@/components/money/month-days'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useExpenseShares } from '@/hooks/use-expense-shares'
import { useBudgets } from '@/hooks/use-budgets'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useMoneyMonths } from '@/hooks/use-money-months'
import { useFxRates } from '@/hooks/use-fx-rates'
import { withYourShare } from '@/lib/shares'
import { computeBudgetProgress } from '@/lib/budget-exec'
import { convertViaRates } from '@/lib/fx'
import { formatMinor } from '@/lib/currency'
import { formatLocalDate } from '@/lib/format'
import { SUPPORTED_CURRENCIES } from '@/lib/op-schemas/money'
import type { MoneyEntryRow } from '@/lib/dexie'

/** Whole days from local day `a` to local day `b`. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * The one green panel on Money home: this month's spend (your share of shared entries),
 * a bar per day, and the supporting figures the data can back: what is left of the
 * budgets, where the month lands at this pace, and what came in. "This month" is the
 * owner's money month: the calendar month, or payday to payday (src/lib/money-period.ts).
 */
export function MonthPanel({ userId }: { userId: string }) {
  const { prefs } = useUserPrefs()
  const { rates } = useFxRates([...SUPPORTED_CURRENCIES])
  const primary = prefs.primary_currency
  const shares = useExpenseShares(userId)
  const allRaw = useMoneyEntries(userId)
  const all = useMemo(() => withYourShare(allRaw, shares), [allRaw, shares])
  const budgets = useBudgets(userId)
  const months = useMoneyMonths(userId)

  // The clock is read once per mount, inside useMemo (react-hooks/purity).
  const todayKey = useMemo(() => months.dayKey(new Date().toISOString()), [months])

  const toPrimary = useMemo(() => (e: MoneyEntryRow): number =>
    e.currency === primary ? e.amount : convertViaRates(e.amount, e.currency, primary, e.occurred_at, rates, prefs.fx_overrides ?? {})?.amount ?? 0,
  [primary, rates, prefs.fx_overrides])

  const month = useMemo(() => {
    const monthKey = months.cal.keyOfDay(todayKey)
    const { from, to } = months.cal.daysOf(monthKey)
    const days: number[] = new Array(daysBetween(from, to)).fill(0)
    const today = daysBetween(from, todayKey) + 1
    let spent = 0
    let income = 0
    for (const e of all) {
      const key = months.dayKey(e.occurred_at)
      if (!key || key < from || key >= to) continue
      const amount = toPrimary(e)
      if (e.direction === 'in') { income += amount; continue }
      spent += amount
      days[daysBetween(from, key)] += amount
    }
    const labels = days.map((_, i) => formatLocalDate(shiftDayKey(from, i), 'UTC', { day: 'numeric', month: 'short' }))
    return { monthKey, from, today, days, labels, spent, income }
  }, [all, todayKey, months, toPrimary])

  const budget = useMemo(() => {
    const progress = computeBudgetProgress(all, budgets, month.monthKey, prefs.tz, toPrimary, months.periodOf)
    return {
      count: progress.length,
      limit: progress.reduce((n, p) => n + p.limit, 0),
      spent: progress.reduce((n, p) => n + p.spent, 0),
    }
  }, [all, budgets, month.monthKey, prefs.tz, toPrimary, months.periodOf])

  const fmt = (minor: number) => formatMinor(minor, primary, 0)
  // Named after the month it mostly covers; a payday month also says where it began.
  const monthLong = formatLocalDate(`${month.monthKey}-15`, 'UTC', { month: 'long' })
  const started = month.from.endsWith('-01') ? '' : ` from ${month.labels[0]}`
  const total = month.days.length
  const left = budget.limit - budget.spent
  const net = month.income - month.spent

  const stats: React.ReactNode[] = []
  if (budget.count > 0) {
    stats.push(left >= 0
      ? <PanelStat key="left" label={`Left of ${fmt(budget.limit)} in budgets`} value={fmt(left)} />
      : <PanelStat key="left" label={`Over ${fmt(budget.limit)} in budgets`} value={fmt(-left)} highlight />)
    if (month.spent > 0 && month.today < total) {
      stats.push(<PanelStat key="pace" label="At this pace" value={fmt(Math.round((month.spent / month.today) * total))} />)
    }
  }
  if (month.income > 0) {
    stats.push(<PanelStat key="earned" label="Earned" value={fmt(month.income)} />)
    stats.push(<PanelStat key="net" label={net >= 0 ? 'Saved' : 'Overspent'} value={fmt(Math.abs(net))} highlight={net < 0} />)
  }

  return (
    <SummaryPanel
      eyebrow={`${monthLong}${started}, day ${month.today} of ${total}`}
      value={fmt(month.spent)}
      unit="spent"
      stats={stats.length > 0 ? stats : undefined}
    >
      <DayStrip days={month.days} today={month.today} labels={month.labels} format={fmt} />
    </SummaryPanel>
  )
}
