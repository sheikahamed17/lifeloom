import { describe, it, expect } from 'vitest'
import { makePeriodCalendar, periodKeyer } from '@/lib/money-period'
import { buildSeeds, demoSalaryAt, DEMO_TZ } from '@/lib/demo-seed'
import { extractAlertIdentifiers, matchAccountFromText, planAccountBackfill, type MatchableAccount } from '@/lib/account-match'
import { pickDefaultAccountId } from '@/lib/default-account'
import { MoneyPayloadSchema } from '@/lib/op-schemas/money'
import { AccountPayloadSchema } from '@/lib/op-schemas/account'
import { PersonPayloadSchema } from '@/lib/op-schemas/person'
import { ExpenseSharePayloadSchema } from '@/lib/op-schemas/expense-share'
import { suggestPayer } from '@/lib/people-match'
import { reviewQueue } from '@/lib/review-queue'
import { categorySuggester, reviewRows } from '@/lib/category-suggest'
import { ruleCategory, type RuleCategory } from '@/lib/category-rules'
import { CategoryPayloadSchema } from '@/lib/op-schemas/category'
import type { CategoryRow, MoneyEntryRow } from '@/lib/dexie'

// The demo must show what the real app would do with this data — so the seeded
// alerts are checked against the actual matcher, not hand-maintained claims.
describe('demo seed — account auto-pick showcase', () => {
  const seeds = buildSeeds()
  const accounts: MatchableAccount[] = seeds
    .filter(s => s.kind === 'account')
    .map(s => ({ id: s.id, name: s.payload.name as string, match_hints: (s.payload.match_hints as string | undefined) ?? null, is_archived: 0, created_at: s.at }))
  const alerts = seeds.filter(s => s.kind === 'money' && (s.payload.source === 'email' || s.payload.source === 'sms'))

  it('seeds valid account and money payloads', () => {
    for (const s of seeds.filter(x => x.kind === 'account')) expect(AccountPayloadSchema.safeParse(s.payload).success).toBe(true)
    for (const s of seeds.filter(x => x.kind === 'money')) expect(MoneyPayloadSchema.safeParse(s.payload).success).toBe(true)
  })

  it('seeds one person with one outstanding half-rent share of ₹10,000 (what "Arun paid me 10000" settles)', () => {
    const people = seeds.filter(s => s.kind === 'person')
    const shares = seeds.filter(s => s.kind === 'expense_share')
    expect(people).toHaveLength(1)
    for (const p of people) expect(PersonPayloadSchema.safeParse(p.payload).success).toBe(true)
    for (const s of shares) expect(ExpenseSharePayloadSchema.safeParse(s.payload).success).toBe(true)
    const rent = seeds.find(s => s.kind === 'money' && s.id === (shares[0].payload.money_entry_id as string))
    expect(rent?.payload.amount).toBe(2000000)
    expect(shares.map(s => s.payload.amount)).toEqual([1000000])
  })

  it('seeds one untagged UPI credit whose sender is suggested as Arun paying back', () => {
    const people = seeds.filter(s => s.kind === 'person').map(s => ({ id: s.id, name: s.payload.name as string }))
    const credits = alerts.filter(a => a.payload.direction === 'in')
    expect(credits).toHaveLength(1)
    expect(credits[0].payload.category_id).toBeNull()
    expect(credits[0].payload.settles_person_id).toBeUndefined()
    expect(suggestPayer(credits[0].payload.merchant as string, people)).toEqual({ personId: 'demo-person-arun', via: 'name' })
  })

  it('every tagged alert carries exactly the account the matcher picks from its text', () => {
    const tagged = alerts.filter(a => a.payload.account_id)
    expect(tagged.length).toBeGreaterThanOrEqual(3)
    for (const a of tagged) expect(matchAccountFromText(a.payload.raw_input as string, accounts)).toBe(a.payload.account_id)
  })

  it('has one unknown-card alert (pill) and exactly one matchable untagged alert (Past alerts)', () => {
    const untagged = alerts.filter(a => !a.payload.account_id)
    const unknown = untagged.filter(a => matchAccountFromText(a.payload.raw_input as string, accounts) === null)
    expect(unknown).toHaveLength(1)
    expect(extractAlertIdentifiers(unknown[0].payload.raw_input as string)).toEqual(['1188'])

    const plan = planAccountBackfill(
      alerts.map(a => ({ id: a.id, source: a.payload.source as string, raw_input: a.payload.raw_input as string, account_id: (a.payload.account_id as string | null) ?? null, deleted_at: null })),
      accounts,
    )
    expect(plan).toEqual([{ id: expect.any(String), account_id: 'demo-acct-card' }])
  })

  it('offers "File all 2 as Groceries" for the unfiled FRESH BASKET alerts', () => {
    const entries = seeds.filter(s => s.kind === 'money').map(s => ({ ...s.payload, id: s.id, deleted_at: null }) as unknown as MoneyEntryRow)
    const categories = seeds.filter(s => s.kind === 'category').map(s => ({ ...s.payload, id: s.id, deleted_at: null, is_archived: 0 }) as unknown as CategoryRow)
    const rows = reviewRows(reviewQueue(entries, accounts.length), categorySuggester(entries, categories))
    const group = rows.find(r => r.kind === 'group')
    expect(group?.kind === 'group' && group.items.map(i => i.entry.merchant)).toEqual(['FRESH BASKET', 'FRESH BASKET'])
    expect(group?.kind === 'group' && group.suggestion.id).toBe('demo-cat-groceries')
  })

  it('seeds one valid "always file" rule: METROTRANSIT under Transport', () => {
    const categories = seeds.filter(s => s.kind === 'category')
    for (const s of categories) expect(CategoryPayloadSchema.safeParse(s.payload).success).toBe(true)
    const rows = categories.map(s => ({ ...s.payload, id: s.id }) as unknown as RuleCategory)
    expect(ruleCategory('METROTRANSIT', 'out', rows)?.id).toBe('demo-cat-transport')
    expect(categories.filter(s => s.payload.match_merchants)).toHaveLength(1)
  })

  it('stars Everyday Bank as the default account', () => {
    const rows = seeds.filter(s => s.kind === 'account').map(s => ({
      id: s.id, is_default: s.payload.is_default as number | undefined, is_archived: 0, deleted_at: null, updated_at: s.at,
    }))
    expect(pickDefaultAccountId(rows)).toBe('demo-acct-bank')
  })
})

describe('demo seed — insights', () => {
  it('writes digest metrics the Insights card can read (no "₹NaN")', async () => {
    const { InsightPayloadSchema } = await import('@/lib/op-schemas/insight')
    const insights = buildSeeds().filter(s => s.kind === 'insight')
    expect(insights.length).toBeGreaterThan(0)
    for (const s of insights) {
      expect(InsightPayloadSchema.safeParse(s.payload).success).toBe(true)
      const m = JSON.parse(s.payload.metrics as string)
      expect(typeof m.spend_total).toBe('number')
      expect(typeof m.income_total).toBe('number')
    }
  })
})

// The demo starts with payday months on, so its salary must open the current money month.
describe('demo seed — payday month showcase', () => {
  const at = (iso: string) => demoSalaryAt(new Date(iso).getTime())

  it('dates the salary at 10:00 IST on the last working day of the month before', () => {
    expect(at('2026-12-01T06:00:00Z')).toBe('2026-11-30T04:30:00.000Z')   // Mon 30 Nov
    expect(at('2026-11-29T06:00:00Z')).toBe('2026-10-30T04:30:00.000Z')   // 31 Oct was a Saturday
  })

  it('never dates it in the future when payday is today', () => {
    expect(at('2026-12-31T02:00:00Z')).toBe('2026-12-31T02:00:00.000Z')   // 07:30 IST on payday
    expect(at('2026-12-31T06:00:00Z')).toBe('2026-12-31T04:30:00.000Z')
  })

  it('the seeded salary falls in the current payday month', () => {
    const salary = buildSeeds().find(s => s.kind === 'money' && s.payload.category_id === 'demo-cat-salary')
    const key = periodKeyer(makePeriodCalendar('payday'), DEMO_TZ)
    expect(key(salary?.payload.occurred_at as string)).toBe(key(new Date().toISOString()))
  })
})
