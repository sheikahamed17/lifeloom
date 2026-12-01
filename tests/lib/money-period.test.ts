import { describe, it, expect } from 'vitest'
import {
  makePeriodCalendar,
  salaryDays,
  dayStartIso,
  periodBoundsIso,
  lastPeriods,
  paydayPeriodFor,
  periodKeyer,
  SALARY_SNAP_DAYS,
  SO_FAR_SLACK_MS,
} from '@/lib/money-period'
import { computeMoneySeries } from '@/lib/query-money-exec'
import type { MoneyEntryRow } from '@/lib/dexie'

const payday = makePeriodCalendar('payday')
const calendar = makePeriodCalendar('calendar')

describe('calendar months', () => {
  it('runs from the 1st to the 1st', () => {
    expect(calendar.daysOf('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' })
    expect(calendar.keyOfDay('2026-11-30')).toBe('2026-11')
    expect(calendar.keyOfDay('2026-12-01')).toBe('2026-12')
  })
})

describe('payday months (last working day of the month before)', () => {
  it('matches the owner’s examples: 30 Oct (31 Oct is a Saturday), 30 Nov, 31 Dec', () => {
    expect(payday.startOf('2026-11')).toBe('2026-10-30')
    expect(payday.startOf('2026-12')).toBe('2026-11-30')
    expect(payday.startOf('2027-01')).toBe('2026-12-31')
  })

  it('December runs from 30 Nov up to, not including, 31 Dec', () => {
    expect(payday.daysOf('2026-12')).toEqual({ from: '2026-11-30', to: '2026-12-31' })
  })

  it('puts the payday itself in the new month and the day before in the old one', () => {
    expect(payday.keyOfDay('2026-11-30')).toBe('2026-12')
    expect(payday.keyOfDay('2026-11-29')).toBe('2026-11')
    expect(payday.keyOfDay('2026-10-30')).toBe('2026-11')
    expect(payday.keyOfDay('2026-10-29')).toBe('2026-10')
    expect(payday.keyOfDay('2026-12-30')).toBe('2026-12')
  })

  it('rolls over the year: 31 Dec 2026 is January 2027', () => {
    expect(payday.keyOfDay('2026-12-31')).toBe('2027-01')
    expect(payday.daysOf('2027-01')).toEqual({ from: '2026-12-31', to: '2027-01-29' })
  })

  it('handles February (28 Feb 2027 is a Sunday, so March starts on Friday 26 Feb)', () => {
    expect(payday.daysOf('2027-02')).toEqual({ from: '2027-01-29', to: '2027-02-26' })
  })

  it('shifts keys by whole months across years', () => {
    expect(payday.shift('2027-01', -1)).toBe('2026-12')
    expect(payday.shift('2026-12', 1)).toBe('2027-01')
    expect(payday.shift('2026-03', -14)).toBe('2025-01')
  })
})

describe('matching a salary that came early', () => {
  it('starts the month on a salary logged up to 7 days before the payday', () => {
    // Payday for December is Mon 30 Nov; a holiday-early salary on Fri 27 Nov.
    const cal = makePeriodCalendar('payday', ['2026-11-27'])
    expect(cal.startOf('2026-12')).toBe('2026-11-27')
    expect(cal.keyOfDay('2026-11-27')).toBe('2026-12')
    expect(cal.keyOfDay('2026-11-26')).toBe('2026-11')
    // November then ends the day before.
    expect(cal.daysOf('2026-11')).toEqual({ from: '2026-10-30', to: '2026-11-27' })
  })

  it(`ignores a salary more than ${SALARY_SNAP_DAYS} days early, and one on or after the payday`, () => {
    const cal = makePeriodCalendar('payday', ['2026-11-22', '2026-11-30', '2026-12-02'])
    expect(cal.startOf('2026-12')).toBe('2026-11-30')
  })

  it('takes the earliest salary in the window', () => {
    const cal = makePeriodCalendar('payday', ['2026-11-28', '2026-11-25'])
    expect(cal.startOf('2026-12')).toBe('2026-11-25')
  })

  it('a late salary does not move the month (it simply lands in the new one)', () => {
    const cal = makePeriodCalendar('payday', ['2026-12-01'])
    expect(cal.keyOfDay('2026-12-01')).toBe('2026-12')
    expect(cal.startOf('2026-12')).toBe('2026-11-30')
  })

  it('calendar months never move', () => {
    const cal = makePeriodCalendar('calendar', ['2026-11-27'])
    expect(cal.startOf('2026-12')).toBe('2026-12-01')
  })
})

describe('salaryDays', () => {
  const resolve = (id: string | null) =>
    id === 'c-sal' ? { name: 'Salary', icon: null, kind: 'income' as const }
      : id === 'c-sal2' ? { name: 'Salary (TCS)', icon: null, kind: 'income' as const }
        : id === 'c-food' ? { name: 'Food', icon: null, kind: 'spend' as const }
          : null
  const base = { direction: 'in' as const, deleted_at: null, settles_person_id: null }
  const dayKey = (iso: string) => iso.slice(0, 10)

  it('keeps income in a category whose name says salary', () => {
    const days = salaryDays([
      { ...base, category_id: 'c-sal', occurred_at: '2026-11-30T05:00:00Z' },
      { ...base, category_id: 'c-sal2', occurred_at: '2026-10-30T05:00:00Z' },
    ], resolve, dayKey)
    expect(days.sort()).toEqual(['2026-10-30', '2026-11-30'])
  })

  it('skips spending, deleted entries, repayments and other categories', () => {
    const days = salaryDays([
      { ...base, direction: 'out', category_id: 'c-sal', occurred_at: '2026-11-01T05:00:00Z' },
      { ...base, deleted_at: '2026-11-03T00:00:00Z', category_id: 'c-sal', occurred_at: '2026-11-02T05:00:00Z' },
      { ...base, settles_person_id: 'p1', category_id: 'c-sal', occurred_at: '2026-11-03T05:00:00Z' },
      { ...base, category_id: 'c-food', occurred_at: '2026-11-04T05:00:00Z' },
      { ...base, category_id: null, occurred_at: '2026-11-05T05:00:00Z' },
    ], resolve, dayKey)
    expect(days).toEqual([])
  })
})

describe('instants in the owner’s time zone', () => {
  it('local midnight in Asia/Kolkata is 18:30 UTC the day before', () => {
    expect(dayStartIso('2026-11-30', 'Asia/Kolkata')).toBe('2026-11-29T18:30:00.000Z')
  })

  it('follows a DST change (New York, 8 Mar 2026 starts at -05:00, 9 Mar at -04:00)', () => {
    expect(dayStartIso('2026-03-08', 'America/New_York')).toBe('2026-03-08T05:00:00.000Z')
    expect(dayStartIso('2026-03-09', 'America/New_York')).toBe('2026-03-09T04:00:00.000Z')
  })

  it('treats an unknown zone as UTC', () => {
    expect(dayStartIso('2026-11-30', 'Not/AZone')).toBe('2026-11-30T00:00:00.000Z')
  })

  it('gives a period’s ISO bounds, so 23:00 UTC on 29 Nov (30 Nov in India) is December', () => {
    const b = periodBoundsIso(payday, '2026-12', 'Asia/Kolkata')
    expect(b).toEqual({ from: '2026-11-29T18:30:00.000Z', to: '2026-12-30T18:30:00.000Z' })
    const iso = '2026-11-29T23:00:00.000Z'
    expect(iso >= b.from && iso < b.to).toBe(true)
  })

  it('calendar months start at local midnight on the 1st, not UTC midnight (the filter and analytics used UTC before)', () => {
    expect(periodBoundsIso(calendar, '2026-12', 'Asia/Kolkata')).toEqual({ from: '2026-11-30T18:30:00.000Z', to: '2026-12-31T18:30:00.000Z' })
    // 1 Dec 03:00 in India is 30 Nov 21:30 UTC: December locally, November in UTC.
    const iso = '2026-11-30T21:30:00.000Z'
    const b = periodBoundsIso(calendar, '2026-12', 'Asia/Kolkata')
    expect(iso >= b.from && iso < b.to).toBe(true)
    expect(lastPeriods(calendar, '2027-01', 2, 'UTC').map(p => [p.from, p.to])).toEqual([
      ['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'],
      ['2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z'],
    ])
  })

  it('lists the last N periods oldest first, with month labels', () => {
    const list = lastPeriods(payday, '2026-12', 3, 'Asia/Kolkata')
    expect(list.map(p => p.key)).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(list.map(p => p.label)).toEqual(['Oct', 'Nov', 'Dec'])
    expect(list[2].from).toBe('2026-11-29T18:30:00.000Z')
  })
})

describe('paydayPeriodFor (a calendar month the assistant named → the payday month)', () => {
  const tz = 'Asia/Kolkata'
  it('maps UTC calendar-month bounds onto the payday month', () => {
    const p = paydayPeriodFor({ from: '2026-12-01T00:00:00Z', to: '2027-01-01T00:00:00Z' }, payday, tz)
    expect(p).toEqual({ key: '2026-12', ...periodBoundsIso(payday, '2026-12', tz) })
  })

  it('maps local-midnight calendar-month bounds too', () => {
    const p = paydayPeriodFor({ from: '2026-11-01T00:00:00+05:30', to: '2026-12-01T00:00:00+05:30' }, payday, tz)
    expect(p).toEqual({ key: '2026-11', ...periodBoundsIso(payday, '2026-11', tz) })
  })

  it('leaves any other range alone (last 30 days, a week, two months)', () => {
    const ranges = [
      { from: '2026-11-01T00:00:00Z', to: '2026-11-30T00:00:00Z' },
      { from: '2026-11-23T00:00:00Z', to: '2026-11-30T00:00:00Z' },
      { from: '2026-10-01T00:00:00Z', to: '2026-12-01T00:00:00Z' },
    ]
    for (const r of ranges) expect(paydayPeriodFor(r, payday, tz)).toBeNull()
  })

  it('does nothing in calendar mode', () => {
    expect(paydayPeriodFor({ from: '2026-12-01T00:00:00Z', to: '2027-01-01T00:00:00Z' }, calendar, tz)).toBeNull()
  })

  describe('"this month so far" (the 1st up to now)', () => {
    const now = new Date('2026-12-02T06:00:00Z').getTime()   // 2 Dec, 11:30 IST
    const soFar = (from: string, to = new Date(now).toISOString()) => paydayPeriodFor({ from, to }, payday, tz, now)

    it('runs from payday (30 Nov) up to now, from local or UTC midnight on the 1st', () => {
      const want = { key: '2026-12', from: '2026-11-29T18:30:00.000Z', to: '2026-12-02T06:00:00.000Z' }
      expect(soFar('2026-11-30T18:30:00Z')).toEqual(want)
      expect(soFar('2026-12-01T00:00:00Z')).toEqual(want)
    })

    it('allows the end a few minutes off the clock, but not more', () => {
      expect(soFar('2026-12-01T00:00:00Z', new Date(now - SO_FAR_SLACK_MS).toISOString())?.key).toBe('2026-12')
      expect(soFar('2026-12-01T00:00:00Z', new Date(now - SO_FAR_SLACK_MS - 60_000).toISOString())).toBeNull()
    })

    it('leaves a range that only looks similar alone: the first week, or no clock given', () => {
      expect(soFar('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z')).toBeNull()
      expect(paydayPeriodFor({ from: '2026-12-01T00:00:00Z', to: new Date(now).toISOString() }, payday, tz)).toBeNull()
    })

    it('stops at the end of the payday month when it has already ended (30 Nov, after payday)', () => {
      const evening = new Date('2026-11-30T14:00:00Z').getTime()   // 19:30 IST on payday
      const p = paydayPeriodFor({ from: '2026-10-31T18:30:00Z', to: new Date(evening).toISOString() }, payday, tz, evening)
      expect(p).toEqual({ key: '2026-11', from: '2026-10-29T18:30:00.000Z', to: '2026-11-29T18:30:00.000Z' })
    })
  })
})

describe('month buckets in answers follow money months', () => {
  const tz = 'Asia/Kolkata'
  const entry = (id: string, occurred_at: string, amount: number) => ({
    id, user_id: 'u', amount, currency: 'INR', direction: 'out', category_id: null, description: null, occurred_at,
    source: 'manual', receipt_key: null, raw_input: null, recurring_rule_id: null, merchant: null, tags: [], account_id: null,
    field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '',
  }) as MoneyEntryRow
  // 29 Nov is November; 30 Nov 10:00 IST (payday) is December.
  const entries = [entry('a', '2026-11-29T06:00:00Z', 100), entry('b', '2026-11-30T04:30:00Z', 200), entry('c', '2026-12-10T06:00:00Z', 50)]
  const options = { from: '2026-10-29T18:30:00Z', to: '2026-12-30T18:30:00Z', bucket: 'month' as const, direction: 'out' as const }

  it('puts payday spending in the new month', () => {
    const series = computeMoneySeries(entries, options, e => e.amount, { keyOf: periodKeyer(payday, tz), shift: payday.shift })
    expect(series).toEqual([{ label: '2026-11', amount: 100 }, { label: '2026-12', amount: 250 }])
  })

  it('without money months, keeps UTC calendar months', () => {
    const series = computeMoneySeries(entries, options, e => e.amount)
    expect(series.map(s => s.label)).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(series.find(s => s.label === '2026-11')?.amount).toBe(300)
  })
})
