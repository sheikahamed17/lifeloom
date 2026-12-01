import { formatLocalDate } from '@/lib/format'

/** Returns a function giving "YYYY-MM-DD" of an ISO instant as seen in `tz` (UTC when the tz is invalid). */
export { dayKeyer as makeDayKeyer } from '@/lib/money-period'

/** The day key `delta` days away from `key` ("YYYY-MM-DD"). */
export function shiftDayKey(key: string, delta: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

/** "Today, 14 Nov", "Yesterday, 13 Nov", "12 Nov", or "30 Dec 2025" for another year. */
export function dayHeading(key: string, todayKey: string): string {
  if (!key) return 'No date'
  const sameYear = key.slice(0, 4) === todayKey.slice(0, 4)
  const date = formatLocalDate(key, 'UTC', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
  if (key === todayKey) return `Today, ${date}`
  if (key === shiftDayKey(todayKey, -1)) return `Yesterday, ${date}`
  return date
}
