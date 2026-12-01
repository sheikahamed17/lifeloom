import type { BudgetRow, MoneyEntryRow } from '@/lib/dexie'

export type BudgetProgress = {
  categoryId: string
  limit: number                     // in user's PRIMARY currency minor units (whole yen for JPY, cents for USD/INR/etc)
  spent: number                     // in user's PRIMARY currency minor units (whole yen for JPY, cents for USD/INR/etc)
  pct: number                       // rounded, display only
  state: 'ok' | 'warn' | 'over'
}

/** "YYYY-MM" of an ISO instant as seen in the given IANA tz (UTC if the zone is unknown). */
export function yearMonthInTz(iso: string, tz: string): string {
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' })
  } catch {
    // A zone stored before PUT /api/user-prefs validated it used to stop the budgets cron for everyone.
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit' })
  }
  const parts = fmt.formatToParts(new Date(iso))
  const y = parts.find(p => p.type === 'year')!.value
  const m = parts.find(p => p.type === 'month')!.value
  return `${y}-${m}`
}

export function computeBudgetProgress(
  entries: MoneyEntryRow[],
  budgets: BudgetRow[],
  monthKey: string,
  tz: string,
  toPrimary: (e: MoneyEntryRow) => number,
  /** Month key of an entry; defaults to its calendar month in `tz`. Pass the money-month keyer for payday months. */
  periodOf: (iso: string) => string = iso => yearMonthInTz(iso, tz),
): BudgetProgress[] {
  const spentByCat = new Map<string, number>()
  for (const e of entries) {
    if (e.deleted_at) continue
    if (e.direction !== 'out') continue
    if (!e.category_id) continue
    if (periodOf(e.occurred_at) !== monthKey) continue
    spentByCat.set(e.category_id, (spentByCat.get(e.category_id) ?? 0) + toPrimary(e))
  }

  return budgets
    .filter(b => !b.deleted_at)
    .map(b => {
      const spent = spentByCat.get(b.category_id) ?? 0
      const limit = b.amount
      const ratio = limit > 0 ? spent / limit : 0
      const state: BudgetProgress['state'] = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok'
      return { categoryId: b.category_id, limit, spent, pct: Math.round(ratio * 100), state }
    })
    .sort((a, b) => b.pct - a.pct)
}
