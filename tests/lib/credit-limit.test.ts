import { describe, it, expect } from 'vitest'
import type { RecurringRuleRow } from '@/lib/dexie'
import { limitGroups, limitPhrases, planHold, type LimitGroup } from '@/lib/loans'

type Card = { id: string; name: string; type: 'liability'; liability_kind?: null; credit_limit?: number | null; limit_shared_with?: string | null; is_archived?: number }
const cardA: Card = { id: 'a', name: 'Card A', type: 'liability', credit_limit: 10000000 }
const cardB: Card = { id: 'cardB', name: 'Card B', type: 'liability', limit_shared_with: 'a' }
const other: Card = { id: 'other', name: 'Other card', type: 'liability', credit_limit: 5000000 }
const nolimit: Card = { id: 'nl', name: 'No limit set', type: 'liability' }

const rule = (o: Partial<RecurringRuleRow>): RecurringRuleRow => ({
  id: 'r', user_id: 'u', amount: 200000, currency: 'INR', direction: 'out', category_id: null, description: 'Headphones',
  period: 'monthly', interval_count: 1, anchor_at: '2026-12-13T06:30:00.000Z', next_due_at: '2026-12-13T06:30:00.000Z',
  end_condition_kind: 'count', end_count: 5, end_until: null, occurrences_so_far: 0, is_active: 1,
  account_id: 'a', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})

describe('planHold', () => {
  it('is what the plan holds on the limit while it has payments left', () => {
    expect(planHold(rule({ limit_hold: 2400000 }))).toBe(2400000)
    expect(planHold(rule({ limit_hold: 2400000, occurrences_so_far: 5, is_active: 0 }))).toBe(0)   // finished: released
    expect(planHold(rule({ limit_hold: null }))).toBe(0)
    expect(planHold(rule({ limit_hold: 2400000, deleted_at: '2026-12-20T00:00:00.000Z' }))).toBe(0)
  })
})

describe('limitGroups', () => {
  const owed = new Map([['a', 0], ['cardB', 1200000], ['other', 100000], ['nl', 50000]])

  it('pools cards that share a limit and takes off what they owe and what plans hold', () => {
    const groups = limitGroups([cardA, cardB, other, nolimit], owed, [rule({ limit_hold: 2400000 })])
    expect(groups).toEqual([
      { holderId: 'a', cardIds: ['a', 'cardB'], limit: 10000000, owed: 1200000, held: 2400000, available: 10000000 - 1200000 - 2400000 },
      { holderId: 'other', cardIds: ['other'], limit: 5000000, owed: 100000, held: 0, available: 4900000 },
    ])
  })

  it('a plan on the sharing card holds the shared limit too', () => {
    const [g] = limitGroups([cardA, cardB], owed, [rule({ account_id: 'cardB', limit_hold: 100000 })])
    expect(g.held).toBe(100000)
  })

  it('a card in credit gives limit back', () => {
    const [g] = limitGroups([cardA, cardB], new Map([['a', -50000], ['cardB', 0]]), [])
    expect(g.available).toBe(10050000)
  })

  it('a card sharing a limit that is not set, or a card it can\'t find, has no group', () => {
    expect(limitGroups([{ ...cardB, limit_shared_with: 'gone' }, nolimit], owed, [])).toEqual([])
    expect(limitGroups([{ ...cardA, credit_limit: null }, cardB], owed, [])).toEqual([])
  })

  it('leaves archived cards out', () => {
    const [g] = limitGroups([cardA, { ...cardB, is_archived: 1 }], owed, [])
    expect(g.cardIds).toEqual(['a'])
  })
})

describe('limitGroups: chains, loops and currencies', () => {
  const owed = new Map([['a', 100000], ['b', 200000], ['c', 300000]])
  it('follows a chain to the card that carries the limit', () => {
    const cards = [{ id: 'a', limit_shared_with: 'c' }, { id: 'b', limit_shared_with: 'a' }, { id: 'c', credit_limit: 1000000 }]
    expect(limitGroups(cards, owed, [])).toEqual([{ holderId: 'c', cardIds: ['c', 'a', 'b'], limit: 1000000, owed: 600000, held: 0, available: 400000 }])
  })
  it('a loop, or a card sharing itself, makes no group', () => {
    expect(limitGroups([{ id: 'a', credit_limit: 1000000, limit_shared_with: 'b' }, { id: 'b', credit_limit: 500000, limit_shared_with: 'a' }], owed, [])).toEqual([])
    expect(limitGroups([{ id: 'a', credit_limit: 1000000, limit_shared_with: 'a' }], owed, [])).toEqual([])
  })
  it('leaves a card or plan in another currency out of the sums', () => {
    const cards = [{ id: 'a', currency: 'INR', credit_limit: 1000000 }, { id: 'b', currency: 'USD', limit_shared_with: 'a' }]
    const [g] = limitGroups(cards, owed, [rule({ account_id: 'a', currency: 'USD', limit_hold: 5000 })])
    expect(g).toMatchObject({ cardIds: ['a'], owed: 100000, held: 0 })
  })
})

describe('limitPhrases', () => {
  const fmt = (m: number, c: string) => `${c} ${m / 100}`
  const cards = [{ id: 'a', name: 'Card A', currency: 'INR' }, { id: 'c', name: 'Card C', currency: 'INR' }]
  const g = (o: Partial<LimitGroup>): LimitGroup => ({ holderId: 'a', cardIds: ['a'], limit: 0, owed: 0, held: 0, available: 0, ...o })

  it('says what is left of a single limit, without naming the card', () => {
    expect(limitPhrases([g({ available: 2500000 })], cards, fmt)).toEqual([{ text: 'INR 25000 card limit left', over: false }])
  })
  it('says how far over it is', () => {
    expect(limitPhrases([g({ available: -50000 })], cards, fmt)).toEqual([{ text: 'INR 500 over the card limit', over: true }])
  })
  it('names the card when there is more than one limit', () => {
    expect(limitPhrases([g({ available: 100 }), g({ holderId: 'c', available: 200 })], cards, fmt).map(p => p.text))
      .toEqual(['INR 1 card limit left on Card A', 'INR 2 card limit left on Card C'])
  })
  it('says nothing for no limits, or a card it cannot find', () => {
    expect(limitPhrases([], cards, fmt)).toEqual([])
    expect(limitPhrases([g({ holderId: 'gone' })], cards, fmt)).toEqual([])
  })
})
