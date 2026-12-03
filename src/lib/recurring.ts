import { dayStartIso } from '@/lib/money-period'
import { addDays, addWeeks } from 'date-fns'

export type RecurringRule = {
  id: string
  period: 'daily' | 'weekly' | 'monthly' | 'yearly'
  interval_count: number
  anchor_at: string
  next_due_at: string
  occurrences_so_far: number
  end_condition_kind: 'never' | 'until' | 'count'
  end_until: string | null
  end_count: number | null
  is_active: number
}

// Compute the NEXT ISO timestamp after rule.next_due_at, respecting period + interval.
//
// For monthly/yearly we re-anchor day-of-month from anchor_at so that a rule with
// anchor=Jan 31 produces 31 → 28(or 29) → 31 → 30 → 31 across the year, rather than
// permanently collapsing to 28 after the first Feb hop.
export function computeNextDue(rule: RecurringRule): string {
  const cur = new Date(rule.next_due_at)
  const interval = rule.interval_count

  switch (rule.period) {
    case 'daily':
      return addDays(cur, interval).toISOString()

    case 'weekly':
      return addWeeks(cur, interval).toISOString()

    case 'monthly': {
      const anchor = new Date(rule.anchor_at)
      const anchorDom = anchor.getUTCDate()

      const year = cur.getUTCFullYear()
      const month = cur.getUTCMonth()
      const nextMonth = month + interval
      const nextYear = year + Math.floor(nextMonth / 12)
      const nextMonthInYear = nextMonth % 12

      // Clamp DOM before creating the date
      const targetLastDay = lastDayOfMonthUTC(nextYear, nextMonthInYear)
      const dom = Math.min(anchorDom, targetLastDay)

      return new Date(Date.UTC(nextYear, nextMonthInYear, dom, cur.getUTCHours(), cur.getUTCMinutes(), cur.getUTCSeconds(), cur.getUTCMilliseconds())).toISOString()
    }

    case 'yearly': {
      const anchor = new Date(rule.anchor_at)
      const anchorDom = anchor.getUTCDate()
      const anchorMonth = anchor.getUTCMonth()

      const year = cur.getUTCFullYear()
      const nextYear = year + interval

      // Clamp DOM before creating the date
      const targetLastDay = lastDayOfMonthUTC(nextYear, anchorMonth)
      const dom = Math.min(anchorDom, targetLastDay)

      return new Date(Date.UTC(nextYear, anchorMonth, dom, anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds())).toISOString()
    }
  }
}

// Returns the last day-of-month for a given UTC year+month, computed via the
// "day 0 of next month" trick which is timezone-stable.
function lastDayOfMonthUTC(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
}

export function checkEndConditions(rule: RecurringRule): { is_active: number } {
  if (rule.end_condition_kind === 'never') return { is_active: 1 }
  if (rule.end_condition_kind === 'until') {
    if (!rule.end_until) return { is_active: 1 }
    return { is_active: rule.next_due_at > rule.end_until ? 0 : 1 }
  }
  if (rule.end_condition_kind === 'count') {
    if (rule.end_count == null) return { is_active: 1 }
    return { is_active: rule.occurrences_so_far >= rule.end_count ? 0 : 1 }
  }
  return { is_active: 1 }
}

const REMAINING_CAP = 1000

/**
 * What a rule still has to create: how many entries and the date of the last one.
 * Null for a rule that never ends. Walks the same dates the recur cron would
 * (`computeNextDue` + `checkEndConditions`), so the two always agree.
 */
export function remainingPayments(rule: RecurringRule): { left: number; last: string | null } | null {
  if (rule.end_condition_kind === 'never') return null
  // Rules made in the app before 3 Dec 2026 carry no count on the client; the server's default is 0.
  let cursor = { ...rule, occurrences_so_far: rule.occurrences_so_far ?? 0 }
  let left = 0
  let last: string | null = null
  while (left < REMAINING_CAP && checkEndConditions(cursor).is_active === 1) {
    left++
    last = cursor.next_due_at
    cursor = { ...cursor, next_due_at: computeNextDue(cursor), occurrences_so_far: cursor.occurrences_so_far + 1 }
  }
  return { left, last }
}

/** The end fields for "N more payments": a total count that includes the ones already made. */
export function endForPaymentsLeft(rule: Pick<RecurringRule, 'occurrences_so_far'>, n: number) {
  return { end_condition_kind: 'count' as const, end_count: (rule.occurrences_so_far ?? 0) + n, end_until: null }
}

/** `end_until` for an end date picked as a calendar day: the last moment of that day in `tz`. */
export function endUntilDay(day: string, tz: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  return new Date(Date.parse(dayStartIso(nextDay, tz)) - 1).toISOString()
}

/**
 * The first due date on or after `nowIso`. Used when an ended rule gets more
 * payments, so the cron doesn't add every missed one at once, backdated.
 */
export function nextDueOnOrAfter(rule: RecurringRule, nowIso: string): string {
  let cursor = rule
  for (let i = 0; i < REMAINING_CAP && cursor.next_due_at < nowIso; i++) {
    cursor = { ...cursor, next_due_at: computeNextDue(cursor) }
  }
  return cursor.next_due_at
}

/** True when the rule has an end and has used it up: finished, not paused. */
export function ruleHasEnded(rule: RecurringRule): boolean {
  return remainingPayments(rule)?.left === 0
}

/**
 * One cron pass over a due rule: the due dates to emit an entry for, and the
 * rule's progress afterwards. A rule already past its end emits nothing and is
 * switched off (it can get there when its end is edited while the client's copy
 * of the rule was behind). `cap` bounds a long catch-up.
 */
export function advanceDueRule(
  rule: RecurringRule,
  nowIso: string,
  cap = 100,
): { dues: string[]; next_due_at: string; occurrences_so_far: number; is_active: 0 | 1 } {
  let cur = { ...rule, occurrences_so_far: rule.occurrences_so_far ?? 0 }
  let active: 0 | 1 = cur.is_active === 1 ? 1 : 0
  const dues: string[] = []
  while (active === 1 && cur.next_due_at <= nowIso && dues.length < cap) {
    if (checkEndConditions(cur).is_active === 0) { active = 0; break }
    dues.push(cur.next_due_at)
    const advanced = computeNextDue(cur)
    cur = { ...cur, next_due_at: advanced, occurrences_so_far: cur.occurrences_so_far + 1 }
    active = checkEndConditions(cur).is_active === 1 ? 1 : 0
  }
  return { dues, next_due_at: cur.next_due_at, occurrences_so_far: cur.occurrences_so_far, is_active: active }
}
