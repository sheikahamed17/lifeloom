import { lastWorkingDayOfMonth } from '@/lib/salary-reminder'

/**
 * Money months. A month is named by a 'YYYY-MM' key and covers a run of local days
 * in the owner's time zone:
 *
 * - `calendar`: the 1st up to the 1st of the next month.
 * - `payday`: from the last working day (Mon–Fri) of the month BEFORE, the day a salary
 *   paid "on the last working day" arrives, up to the next one. December 2026 is
 *   30 Nov–30 Dec. If a salary entry was logged up to SALARY_SNAP_DAYS days before
 *   that day (paid early for a holiday), the month starts on the earliest such salary
 *   instead, so it never lands in the old month.
 *
 * Everything that counts "this month" goes through here, so the Money home panel,
 * budgets, filters, analytics and the assistant agree. Nothing is stored: switching
 * the setting regroups history on the next render. Pure; no clock.
 */

export type MonthMode = 'calendar' | 'payday'

/** How early a logged salary may arrive and still start the new month. */
export const SALARY_SNAP_DAYS = 7

export type PeriodCalendar = {
  mode: MonthMode
  /** First local day ('YYYY-MM-DD') of month `key`. */
  startOf(key: string): string
  /** Local days of month `key`; `to` is exclusive (the next month's first day). */
  daysOf(key: string): { from: string; to: string }
  /** Key of the month that holds local day `day`. */
  keyOfDay(day: string): string
  /** The key `delta` months from `key`. */
  shift(key: string, delta: number): string
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function shiftKey(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}

function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

export function makePeriodCalendar(mode: MonthMode, salaryDayList: Iterable<string> = []): PeriodCalendar {
  const salary = [...new Set(salaryDayList)].filter(Boolean).sort()

  const startOf = (key: string): string => {
    if (mode === 'calendar') return `${key}-01`
    const [py, pm] = shiftKey(key, -1).split('-').map(Number)
    const payday = lastWorkingDayOfMonth(py, pm)
    const earliest = shiftDay(payday, -SALARY_SNAP_DAYS)
    // Sorted ascending, so the first hit is the earliest salary in the window.
    const early = salary.find(d => d >= earliest && d < payday)
    return early ?? payday
  }

  return {
    mode,
    startOf,
    daysOf: key => ({ from: startOf(key), to: startOf(shiftKey(key, 1)) }),
    keyOfDay: day => {
      // Every month starts on or before its own 1st and after the 1st of the month
      // before, so a day belongs to its calendar month or to the next one.
      const next = shiftKey(day.slice(0, 7), 1)
      return day >= startOf(next) ? next : day.slice(0, 7)
    },
    shift: shiftKey,
  }
}

type SalaryCandidate = {
  direction: 'in' | 'out'
  category_id: string | null
  occurred_at: string
  deleted_at?: string | null
  settles_person_id?: string | null
}

/**
 * Local days on which a salary was logged: income (not a repayment) in a category
 * whose name says "salary" ("Salary", "Salary (TCS)"). `resolve` must span ALL
 * categories, archived ones too, so an old entry still counts.
 */
export function salaryDays(
  entries: readonly SalaryCandidate[],
  resolve: (categoryId: string | null) => { name: string } | null,
  dayKey: (iso: string) => string,
): string[] {
  const out = new Set<string>()
  for (const e of entries) {
    if (e.deleted_at || e.direction !== 'in' || e.settles_person_id) continue
    const name = resolve(e.category_id)?.name
    if (!name || !/salary/i.test(name)) continue
    const day = dayKey(e.occurred_at)
    if (day) out.add(day)
  }
  return [...out]
}

/** A function giving 'YYYY-MM-DD' of an ISO instant in `tz` (UTC if the zone is unknown; '' for a bad date). */
export function dayKeyer(tz: string): (iso: string) => string {
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, ...opts })
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', ...opts })
  }
  return (iso: string) => {
    const date = new Date(iso)
    if (isNaN(date.getTime())) return ''
    const parts = fmt.formatToParts(date)
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
    return `${get('year')}-${get('month')}-${get('day')}`
  }
}

/** A function giving the month key of an ISO instant ('' for a bad date). */
export function periodKeyer(cal: PeriodCalendar, tz: string): (iso: string) => string {
  const dayKey = dayKeyer(tz)
  return (iso: string) => {
    const day = dayKey(iso)
    return day ? cal.keyOfDay(day) : ''
  }
}

function offsetMs(t: number, fmt: Intl.DateTimeFormat): number {
  const parts = fmt.formatToParts(new Date(t))
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
  return asUtc - t
}

/** The UTC instant (ISO) at which local day `day` starts in `tz` (UTC if the zone is unknown). */
export function dayStartIso(day: string, tz: string): string {
  const opts = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' } as const
  let fmt: Intl.DateTimeFormat
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts })
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts })
  }
  const [y, m, d] = day.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  const first = offsetMs(guess - offsetMs(guess, fmt), fmt)
  return new Date(guess - first).toISOString()
}

/** ISO bounds of month `key` in `tz`: from <= occurred_at < to. */
export function periodBoundsIso(cal: PeriodCalendar, key: string, tz: string): { from: string; to: string } {
  const { from, to } = cal.daysOf(key)
  return { from: dayStartIso(from, tz), to: dayStartIso(to, tz) }
}

export type MoneyPeriod = { key: string; from: string; to: string; label: string }

/** The `count` months ending with `currentKey`, oldest first; labels are short month names. */
export function lastPeriods(cal: PeriodCalendar, currentKey: string, count: number, tz: string): MoneyPeriod[] {
  const out: MoneyPeriod[] = []
  for (let i = count - 1; i >= 0; i--) {
    const key = cal.shift(currentKey, -i)
    const [y, m] = key.split('-').map(Number)
    const label = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
    out.push({ key, ...periodBoundsIso(cal, key, tz), label })
  }
  return out
}

/** How close to "now" the end of a range must be to read as "so far". */
export const SO_FAR_SLACK_MS = 15 * 60_000

/**
 * When a model names "this month" or "last month" it sends calendar-month bounds (the 1st,
 * at UTC or local midnight, up to the next 1st). In payday mode those become the payday
 * month of the same name (with its key, so a caller can step to the month before).
 *
 * "This month so far" comes as the 1st up to now. Given `nowMs`, a range that starts on a
 * calendar 1st and ends within SO_FAR_SLACK_MS of now, inside that month, becomes the payday
 * month of the same name up to now (or to its end, if it has already ended). Any other range
 * comes back null and is used as given.
 */
export function paydayPeriodFor(
  period: { from: string; to: string },
  cal: PeriodCalendar,
  tz: string,
  nowMs?: number,
): { key: string; from: string; to: string } | null {
  if (cal.mode !== 'payday') return null
  const fromMs = new Date(period.from).getTime()
  const toMs = new Date(period.to).getTime()
  if (!isFinite(fromMs) || !isFinite(toMs)) return null
  const calendar = makePeriodCalendar('calendar')
  for (const day of [new Date(fromMs).toISOString().slice(0, 10), new Date(fromMs + 14 * 3600_000).toISOString().slice(0, 10)]) {
    if (!day.endsWith('-01')) continue
    const key = day.slice(0, 7)
    for (const zone of ['UTC', tz]) {
      const b = periodBoundsIso(calendar, key, zone)
      if (new Date(b.from).getTime() !== fromMs) continue
      const endMs = new Date(b.to).getTime()
      if (endMs === toMs) return { key, ...periodBoundsIso(cal, key, tz) }
      if (nowMs !== undefined && toMs < endMs && Math.abs(toMs - nowMs) <= SO_FAR_SLACK_MS) {
        const p = periodBoundsIso(cal, key, tz)
        return { key, from: p.from, to: new Date(Math.min(toMs, new Date(p.to).getTime())).toISOString() }
      }
    }
  }
  return null
}
