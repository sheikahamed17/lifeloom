import { describe, it, expect } from 'vitest'
import { advanceDueRule, endForPaymentsLeft, endUntilDay, nextDueOnOrAfter, remainingPayments, ruleHasEnded, type RecurringRule } from '@/lib/recurring'

// A monthly EMI on the 5th; nothing has been paid by the rule yet.
const emi: RecurringRule = {
  id: 'r1',
  period: 'monthly',
  interval_count: 1,
  anchor_at: '2026-11-05T06:30:00.000Z',
  next_due_at: '2026-12-05T06:30:00.000Z',
  occurrences_so_far: 0,
  end_condition_kind: 'never',
  end_until: null,
  end_count: null,
  is_active: 1,
}

describe('remainingPayments', () => {
  it('is null for a rule that never ends', () => {
    expect(remainingPayments(emi)).toBeNull()
  })

  it('counts what is left of a fixed number of payments and finds the last date', () => {
    expect(remainingPayments({ ...emi, end_condition_kind: 'count', end_count: 4 }))
      .toEqual({ left: 4, last: '2027-03-05T06:30:00.000Z' })
  })

  it('subtracts payments the rule has already made', () => {
    expect(remainingPayments({ ...emi, next_due_at: '2027-02-05T06:30:00.000Z', occurrences_so_far: 2, end_condition_kind: 'count', end_count: 4 }))
      .toEqual({ left: 2, last: '2027-03-05T06:30:00.000Z' })
  })

  it('counts payments up to and including an end date', () => {
    expect(remainingPayments({ ...emi, end_condition_kind: 'until', end_until: endUntilDay('2027-03-05', 'Asia/Kolkata') }))
      .toEqual({ left: 4, last: '2027-03-05T06:30:00.000Z' })
  })

  it('has none left once the count is used up or the date has passed', () => {
    expect(remainingPayments({ ...emi, occurrences_so_far: 4, end_condition_kind: 'count', end_count: 4 })).toEqual({ left: 0, last: null })
    expect(remainingPayments({ ...emi, end_condition_kind: 'until', end_until: endUntilDay('2026-12-04', 'Asia/Kolkata') })).toEqual({ left: 0, last: null })
  })

  it('keeps the anchor day across short months', () => {
    const r: RecurringRule = { ...emi, anchor_at: '2026-12-31T00:00:00.000Z', next_due_at: '2026-12-31T00:00:00.000Z', end_condition_kind: 'count', end_count: 3 }
    expect(remainingPayments(r)).toEqual({ left: 3, last: '2027-02-28T00:00:00.000Z' })
  })
})

describe('endForPaymentsLeft', () => {
  it('turns "N more payments" into a total count including those already made', () => {
    expect(endForPaymentsLeft(emi, 4)).toEqual({ end_condition_kind: 'count', end_count: 4, end_until: null })
    expect(endForPaymentsLeft({ ...emi, occurrences_so_far: 7 }, 5)).toEqual({ end_condition_kind: 'count', end_count: 12, end_until: null })
  })

  it('treats a rule with no stored count (made in the app) as none made yet', () => {
    const noCount = { ...emi, occurrences_so_far: undefined } as unknown as RecurringRule
    expect(endForPaymentsLeft(noCount, 4)).toEqual({ end_condition_kind: 'count', end_count: 4, end_until: null })
    expect(remainingPayments({ ...noCount, end_condition_kind: 'count', end_count: 4 })).toEqual({ left: 4, last: '2027-03-05T06:30:00.000Z' })
  })

  it('agrees with remainingPayments', () => {
    const r = { ...emi, occurrences_so_far: 3 }
    expect(remainingPayments({ ...r, ...endForPaymentsLeft(r, 5) })?.left).toBe(5)
  })
})

describe('endUntilDay', () => {
  it("ends at the last moment of the chosen day in the owner's time zone", () => {
    expect(endUntilDay('2027-04-13', 'UTC')).toBe('2027-04-13T23:59:59.999Z')
    expect(endUntilDay('2027-04-13', 'Asia/Kolkata')).toBe('2027-04-13T18:29:59.999Z')
  })

  it('does not count a payment that falls on the next local day', () => {
    // 4 Mar 2027 00:30 in India is still 3 Mar in UTC.
    const r: RecurringRule = { ...emi, anchor_at: '2027-03-03T19:00:00.000Z', next_due_at: '2027-03-03T19:00:00.000Z', end_condition_kind: 'until', end_until: endUntilDay('2027-03-03', 'Asia/Kolkata') }
    expect(remainingPayments(r)).toEqual({ left: 0, last: null })
  })
})

describe('nextDueOnOrAfter', () => {
  it('skips the dates missed while the rule had ended', () => {
    const ended: RecurringRule = { ...emi, next_due_at: '2026-06-05T06:30:00.000Z', anchor_at: '2026-01-05T06:30:00.000Z' }
    expect(nextDueOnOrAfter(ended, '2026-12-03T10:00:00.000Z')).toBe('2026-12-05T06:30:00.000Z')
  })

  it('leaves a date that is still ahead alone', () => {
    expect(nextDueOnOrAfter(emi, '2026-12-03T10:00:00.000Z')).toBe(emi.next_due_at)
  })
})

describe('ruleHasEnded', () => {
  it('is true only when an end is set and nothing is left', () => {
    expect(ruleHasEnded(emi)).toBe(false)
    expect(ruleHasEnded({ ...emi, end_condition_kind: 'count', end_count: 4 })).toBe(false)
    expect(ruleHasEnded({ ...emi, occurrences_so_far: 4, end_condition_kind: 'count', end_count: 4, is_active: 0 })).toBe(true)
  })
})

describe('advanceDueRule (the recur cron pass)', () => {
  const now = '2026-12-06T02:00:00.000Z'

  it('emits the due payment, counts it and moves to the next date', () => {
    expect(advanceDueRule({ ...emi, end_condition_kind: 'count', end_count: 4 }, now))
      .toEqual({ dues: ['2026-12-05T06:30:00.000Z'], next_due_at: '2027-01-05T06:30:00.000Z', occurrences_so_far: 1, is_active: 1 })
  })

  it('switches the rule off after its last payment', () => {
    const last = { ...emi, occurrences_so_far: 3, end_condition_kind: 'count' as const, end_count: 4 }
    expect(advanceDueRule(last, now)).toMatchObject({ dues: ['2026-12-05T06:30:00.000Z'], occurrences_so_far: 4, is_active: 0 })
  })

  it('emits nothing for a rule already past its end, and switches it off', () => {
    const over = { ...emi, occurrences_so_far: 4, end_condition_kind: 'count' as const, end_count: 4 }
    expect(advanceDueRule(over, now)).toEqual({ dues: [], next_due_at: emi.next_due_at, occurrences_so_far: 4, is_active: 0 })
    const pastDate = { ...emi, end_condition_kind: 'until' as const, end_until: endUntilDay('2026-12-01', 'Asia/Kolkata') }
    expect(advanceDueRule(pastDate, now)).toMatchObject({ dues: [], is_active: 0 })
  })

  it('agrees with remainingPayments on how many entries a rule makes', () => {
    const r = { ...emi, end_condition_kind: 'count' as const, end_count: 4 }
    expect(advanceDueRule(r, '2030-01-01T00:00:00.000Z').dues).toHaveLength(remainingPayments(r)!.left)
  })

  it('treats a missing count as zero', () => {
    const noCount = { ...emi, occurrences_so_far: undefined } as unknown as RecurringRule
    expect(advanceDueRule(noCount, now).occurrences_so_far).toBe(1)
  })
})
