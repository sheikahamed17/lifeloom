import type { MoneyEntryRow } from '@/lib/dexie'

export type MoneySort = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc'

export type MoneyFilter = {
  categoryName: string | null
  source: MoneyEntryRow['source'] | null
  direction: 'out' | 'in' | null
  from: string | null
  to: string | null
  tag: string | null
  /** Set when from/to came from the "When" select, so they follow the month if its start moves. */
  range?: 'this-month' | 'last-month' | null
}

export const EMPTY_MONEY_FILTER: MoneyFilter = {
  categoryName: null,
  source: null,
  direction: null,
  from: null,
  to: null,
  tag: null,
}

export type DateRangeOption = 'this-month' | 'last-month' | 'all'
type Bounds = { from: string; to: string }

/** Which "When" option a filter shows: the one chosen, or the month its dates match. */
export function selectedDateRange(filter: MoneyFilter, current: Bounds, previous: Bounds): DateRangeOption {
  if (filter.range) return filter.range
  if (filter.from === current.from && filter.to === current.to) return 'this-month'
  if (filter.from === previous.from && filter.to === previous.to) return 'last-month'
  return 'all'
}

/**
 * A month chosen in "When" keeps its meaning: when its bounds move (a salary logged early
 * moves the start, or the month turns over), this returns the filter with the new dates.
 * Null when nothing needs to change.
 */
export function followDateRange(filter: MoneyFilter, current: Bounds, previous: Bounds): MoneyFilter | null {
  if (!filter.range) return null
  const want = filter.range === 'this-month' ? current : previous
  return filter.from === want.from && filter.to === want.to ? null : { ...filter, from: want.from, to: want.to }
}

/** Filter then sort money entries. Pure; does not mutate input.
 *  - Category matches by RESOLVED name (dupe/tombstoned ids merge by name)
 *  - categoryName === 'Uncategorized' means resolve→null
 *  - Date range: from <= occurred_at < to
 *  - Amount sorts by amount field
 *  - Date sorts by occurred_at
 */
export function filterSortMoney(
  rows: MoneyEntryRow[],
  filter: MoneyFilter,
  sort: MoneySort,
  resolve: (id: string | null) => { name: string; icon: string | null } | null,
): MoneyEntryRow[] {
  // Filter
  const filtered = rows.filter(r => {
    // Category filter
    if (filter.categoryName !== null) {
      const resolved = resolve(r.category_id)
      const entryName = resolved?.name ?? 'Uncategorized'
      if (entryName !== filter.categoryName) return false
    }

    // Source filter
    if (filter.source !== null && r.source !== filter.source) return false

    // Direction filter
    if (filter.direction !== null && r.direction !== filter.direction) return false

    // Tag filter
    if (filter.tag !== null && !(r.tags ?? []).includes(filter.tag)) return false

    // Date range filter: from <= occurred_at < to
    if (filter.from !== null && r.occurred_at < filter.from) return false
    if (filter.to !== null && r.occurred_at >= filter.to) return false

    return true
  })

  // Sort
  const sorted = [...filtered].sort((a, b) => {
    switch (sort) {
      case 'date-desc':
        return b.occurred_at.localeCompare(a.occurred_at)
      case 'date-asc':
        return a.occurred_at.localeCompare(b.occurred_at)
      case 'amount-desc':
        return b.amount - a.amount
      case 'amount-asc':
        return a.amount - b.amount
    }
  })

  return sorted
}
