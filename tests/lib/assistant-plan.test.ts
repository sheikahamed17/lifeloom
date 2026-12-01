import { describe, it, expect } from 'vitest'
import type { BudgetRow, MoneyEntryRow } from '@/lib/dexie'
import type { ShareLike } from '@/lib/shares'
import {
  AssistantPlanSchema, isAssistantPlan, toAssistantPlan, runPlan, matchesWord, PLAN_MAX_CHANGES,
  type AssistantPlan, type PlanContext,
} from '@/lib/assistant-plan'
import { makePeriodCalendar } from '@/lib/money-period'

const NOW = '2026-11-23T06:00:00.000Z'
const THIS_MONTH = { from: '2026-10-31T18:30:00.000Z', to: '2026-11-30T18:30:00.000Z', label: 'this month' }

const row = (o: Partial<MoneyEntryRow> & { id: string }): MoneyEntryRow => ({
  user_id: 'u', amount: 0, currency: 'INR', direction: 'out', category_id: null, description: null,
  occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', receipt_key: null, raw_input: null, recurring_rule_id: null,
  merchant: null, tags: [], account_id: 'acc-hdfc', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...o,
})

const swiggy = row({ id: 'e-swiggy', amount: 30000, merchant: 'SWIGGY', source: 'email' })
const zomato = row({ id: 'e-zomato', amount: 20000, merchant: 'Zomato Ltd', source: 'email' })
const swiggyOld = row({ id: 'e-swiggy-old', amount: 15000, merchant: 'SWIGGY', occurred_at: '2026-10-10T10:00:00.000Z', category_id: 'c-food' })
const uber = row({ id: 'e-uber', amount: 25000, merchant: 'UBER', category_id: 'c-transport', source: 'email' })
const salary = row({ id: 'e-salary', amount: 9000000, direction: 'in', description: 'Salary', category_id: 'c-salary' })
const repaid = row({ id: 'e-repaid', amount: 30000, direction: 'in', merchant: 'SWIGGY REFUND', settles_person_id: 'p-arun' })

const budgets: BudgetRow[] = [{
  id: 'c-food', user_id: 'u', category_id: 'c-food', amount: 100000, currency: 'INR', field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '',
}]

function ctx(over: Partial<PlanContext> = {}): PlanContext {
  return {
    entries: [swiggy, zomato, swiggyOld, uber, salary, repaid],
    shares: [],
    categories: [
      { id: 'c-food', name: 'Food', kind: 'spend' },
      { id: 'c-transport', name: 'Transport', kind: 'spend' },
      { id: 'c-old', name: 'Takeaway', kind: 'spend', is_archived: 1 },
      { id: 'c-salary', name: 'Salary', kind: 'income' },
    ],
    accounts: [{ id: 'acc-hdfc', name: 'HDFC' }, { id: 'acc-card', name: 'Rewards Card' }],
    budgets,
    primaryCurrency: 'INR',
    tz: 'Asia/Kolkata',
    nowIso: NOW,
    toPrimary: amount => amount,
    ...over,
  }
}

const plan = (steps: unknown[]): AssistantPlan => AssistantPlanSchema.parse({ steps })

describe('AssistantPlanSchema (what the model may send)', () => {
  const find = { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } }

  it('accepts a find, a change and a reply, and defaults direction to out', () => {
    const p = plan([find, { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' }, { id: 's3', op: 'say', text: 'Done: {s2.summary}' }])
    expect(p.steps[0]).toMatchObject({ op: 'find_money', where: { direction: 'out' } })
  })

  it('rejects unknown ops, bad references, duplicate ids, too many steps or changes', () => {
    const bad = [
      [{ id: 's1', op: 'delete_money', entries: '$s1' }],
      [{ id: 's1', op: 'set_category', entries: '$s2', category: 'Food' }, { ...find, id: 's2' }],     // refers forward
      [find, { id: 's2', op: 'say', text: 'x' }, { id: 's3', op: 'set_category', entries: '$s2', category: 'Food' }], // not a find
      [find, { ...find }],                                                                                // duplicate id
      Array.from({ length: 9 }, (_, i) => ({ id: `s${i + 1}`, op: 'say', text: 'x' })),                  // > 8 steps
      [find, ...[2, 3, 4, 5].map(n => ({ id: `s${n}`, op: 'add_tag', entries: '$s1', tag: 't' }))],        // > 3 changes
    ]
    for (const steps of bad) expect(AssistantPlanSchema.safeParse({ steps }).success).toBe(false)
  })

  it('isAssistantPlan checks the wrapper and the steps', () => {
    expect(isAssistantPlan({ kind: 'assistant_plan', steps: [find] })).toBe(true)
    expect(isAssistantPlan({ kind: 'assistant_plan', steps: [] })).toBe(false)
    expect(isAssistantPlan({ kind: 'query_money', steps: [find] })).toBe(false)
  })
})

describe('runPlan — reading', () => {
  it('finds by merchant text, period and direction, and fills the reply on the device', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy', 'zomato'], period: THIS_MONTH } },
      { id: 's2', op: 'say', text: 'You spent {s1.total} on {s1.count} orders ({s1.merchants}).' },
    ]), ctx())
    expect(run.problems).toEqual([])
    expect(run.writes).toEqual([])
    expect(run.reply).toBe('You spent ₹500 on 2 orders (SWIGGY ×1, Zomato Ltd ×1).')
  })

  it('never finds repayments, and totals count only your share of a shared spend', () => {
    const shares: ShareLike[] = [{ id: 'sh', money_entry_id: 'e-swiggy', person_id: 'p-arun', amount: 10000 }]
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'find_money', where: { direction: 'in', text_any: ['swiggy'] } },
      { id: 's3', op: 'say', text: '{s1.summary} | {s2.summary}' },
    ]), ctx({ shares }))
    expect(run.reply).toBe('2 entries, ₹350 | No money in found')
  })

  it('filters by category name (archived names too), uncategorized, account and Needs you', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { category: 'food' } },
      { id: 's2', op: 'find_money', where: { uncategorized: true } },
      { id: 's3', op: 'find_money', where: { account: 'hdfc', needs_review: true } },
      { id: 's4', op: 'say', text: '{s1.count}/{s2.count}/{s3.count}' },
    ]), ctx())
    expect(run.reply).toBe('1/2/2')
  })

  it('breaks spending down by category, biggest first', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: {} },
      { id: 's2', op: 'breakdown', of: '$s1' },
      { id: 's3', op: 'say', text: '{s2.top}' },
    ]), ctx())
    expect(run.reply).toBe('Uncategorized ₹500 · Transport ₹250 · Food ₹150')
  })

  it('reports this month’s budget, or that there is none', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'budget_status', category: 'Food' },
      { id: 's2', op: 'budget_status', category: 'Transport' },
      { id: 's3', op: 'say', text: '{s1.summary} / {s2.summary}' },
    ]), ctx())
    expect(run.reply).toBe('Food: ₹0 of ₹1,000 this month, ₹1,000 left / Transport: ₹250 this month, no budget set')
  })

  it('without a say step, the reply is the summary of the last step that has one', () => {
    const run = runPlan(plan([{ id: 's1', op: 'find_money', where: { text_any: ['uber'] } }]), ctx())
    expect(run.reply).toBe('1 entry, ₹250')
  })
})

describe('runPlan — changes (dry run)', () => {
  it('files what it found, skipping entries already there, and later steps see the change', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy', 'zomato'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
      { id: 's3', op: 'budget_status', category: 'Food' },
      { id: 's4', op: 'say', text: '{s2.summary}. {s3.summary}' },
    ]), ctx())
    expect(run.problems).toEqual([])
    expect(run.writes).toHaveLength(1)
    expect(run.writes[0]).toMatchObject({ stepId: 's2', label: 'File 2 entries under Food' })
    expect(run.writes[0].changes).toEqual([
      { entryId: 'e-swiggy', field: 'category_id', from: null, to: 'c-food' },
      { entryId: 'e-zomato', field: 'category_id', from: null, to: 'c-food' },
    ])
    expect(run.reply).toBe('Filed 2 entries under Food. Food: ₹500 of ₹1,000 this month, ₹500 left')
  })

  it('only files into an active category of the right kind', () => {
    const archived = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Takeaway' },
    ]), ctx())
    expect(archived.problems).toEqual(['There’s no active category called “Takeaway”.'])
    const wrongKind = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Salary' },
    ]), ctx())
    expect(wrongKind.problems).toEqual(['“Salary” is an income category, so it can’t hold spending.'])
  })

  it('tags (normalised, no duplicates) and moves to an account', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['uber'] } },
      { id: 's2', op: 'add_tag', entries: '$s1', tag: '#Work Trip' },
      { id: 's3', op: 'set_account', entries: '$s1', account: 'rewards card' },
    ]), ctx({ entries: [{ ...uber, tags: ['commute'] }] }))
    expect(run.writes.map(w => w.label)).toEqual(['Tag 1 entry #work-trip', 'Move 1 entry to Rewards Card'])
    expect(run.writes[0].changes[0]).toEqual({ entryId: 'e-uber', field: 'tags', from: ['commute'], to: ['commute', 'work-trip'] })
    expect(run.writes[1].changes[0]).toEqual({ entryId: 'e-uber', field: 'account_id', from: 'acc-hdfc', to: 'acc-card' })
  })

  it('a change that touches nothing is not a write', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['uber'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Transport' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), ctx())
    expect(run.writes).toEqual([])
    expect(run.reply).toBe('Nothing to change: already under Transport')
  })

  it('unknown names are problems, not guesses', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { category: 'Fod', account: 'Axis' } },
      { id: 's2', op: 'set_account', entries: '$s1', account: 'Axis' },
    ]), ctx())
    expect(run.problems).toEqual([
      'There’s no category called “Fod”.',
      'There’s no account called “Axis”.',
    ])
  })

  it(`refuses more than ${PLAN_MAX_CHANGES} changes, counted across the whole plan`, () => {
    const many = Array.from({ length: PLAN_MAX_CHANGES + 1 }, (_, i) => row({ id: `m${i}`, amount: 100, merchant: 'SWIGGY' }))
    const one = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
    ]), ctx({ entries: many }))
    expect(one.problems).toEqual([`That would make ${PLAN_MAX_CHANGES + 1} changes; the most at once is ${PLAN_MAX_CHANGES}. Try a shorter period or a specific merchant.`])
    const half = many.slice(0, 150)
    const two = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
      { id: 's3', op: 'add_tag', entries: '$s1', tag: 'work' },
    ]), ctx({ entries: half }))
    expect(two.problems).toEqual([`That would make 300 changes; the most at once is ${PLAN_MAX_CHANGES}. Try a shorter period or a specific merchant.`])
  })
})

describe('runPlan — safety and edges (review follow-ups)', () => {
  it('never changes deleted entries or repayments, even when they match', () => {
    const gone = row({ id: 'e-gone', amount: 100, merchant: 'SWIGGY', source: 'email', deleted_at: 'x' })
    const back = row({ id: 'e-back', amount: 100, merchant: 'SWIGGY', settles_person_id: 'p-arun' })
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
    ]), ctx({ entries: [gone, back] }))
    expect(run.writes).toEqual([])
  })

  it('matches merchants by whole word, not inside other words', () => {
    expect(matchesWord('OLA CABS', 'ola')).toBe(true)
    expect(matchesWord('COCA COLA', 'ola')).toBe(false)
    expect(matchesWord('MOTOROLA', 'ola')).toBe(false)
    expect(matchesWord('UBER *TRIP', 'uber')).toBe(true)
    const run = runPlan(plan([{ id: 's1', op: 'find_money', where: { text_any: ['ola'] } }]), ctx({
      entries: [row({ id: 'a', amount: 100, merchant: 'OLA CABS' }), row({ id: 'b', amount: 100, merchant: 'COCA COLA' })],
    }))
    expect(run.reply).toBe('1 entry, ₹1')
  })

  it('the preview says when more merchants matched than it lists', () => {
    const list = ['A', 'B', 'C', 'D', 'E'].map((m, i) => row({ id: `x${i}`, amount: 100, merchant: `${m} SHOP` }))
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['shop'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
    ]), ctx({ entries: list }))
    expect(run.writes[0].detail).toMatch(/\+2 more · ₹5$/)
  })

  it('a find after filing no longer sees the filed entries in Needs you', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { needs_review: true, text_any: ['swiggy'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
      { id: 's3', op: 'find_money', where: { needs_review: true } },
      { id: 's4', op: 'say', text: '{s3.count}' },
    ]), ctx())
    expect(run.reply).toBe('1')   // only Zomato is still waiting
  })

  it('two change steps on the same field chain: the second starts from the first', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'], period: THIS_MONTH } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
      { id: 's3', op: 'set_category', entries: '$s1', category: 'Transport' },
    ]), ctx())
    expect(run.writes.map(w => w.changes[0])).toEqual([
      { entryId: 'e-swiggy', field: 'category_id', from: null, to: 'c-food' },
      { entryId: 'e-swiggy', field: 'category_id', from: 'c-food', to: 'c-transport' },
    ])
  })

  it('money in can be filed under an income category', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { direction: 'in', text_any: ['bonus'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Salary' },
    ]), ctx({ entries: [row({ id: 'b', amount: 100, direction: 'in', description: 'Bonus' })] }))
    expect(run.writes[0].changes[0]).toMatchObject({ to: 'c-salary' })
  })

  it('same-name categories: filing and the budget agree on the copy with the budget', () => {
    const categories = [
      { id: 'c-food-new', name: 'Food', kind: 'spend' as const, created_at: '2026-01-01' },
      { id: 'c-food', name: 'Food', kind: 'spend' as const, created_at: '2026-06-01' },
    ]
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['zomato'] } },
      { id: 's2', op: 'set_category', entries: '$s1', category: 'Food' },
      { id: 's3', op: 'budget_status', category: 'food' },
      { id: 's4', op: 'say', text: '{s3.summary}' },
    ]), ctx({ categories }))
    expect(run.writes[0].changes[0]).toMatchObject({ to: 'c-food' })
    expect(run.reply).toBe('Food: ₹200 of ₹1,000 this month, ₹800 left')
  })

  it('budget month is taken in the owner’s time zone', () => {
    const edge = row({ id: 'edge', amount: 5000, category_id: 'c-food', occurred_at: '2026-10-31T19:00:00.000Z' })   // 1 Nov 00:30 IST
    const run = runPlan(plan([{ id: 's1', op: 'budget_status', category: 'Food' }]), ctx({ entries: [edge] }))
    expect(run.reply).toBe('Food: ₹50 of ₹1,000 this month, ₹950 left')
  })

  it('period edges compare as times, with or without milliseconds', () => {
    const atStart = row({ id: 'start', amount: 100, merchant: 'XYZ', occurred_at: '2026-11-01T00:00:00.000Z' })
    const atEnd = row({ id: 'end', amount: 100, merchant: 'XYZ', occurred_at: '2026-12-01T00:00:00.000Z' })
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['xyz'], period: { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z', label: 'November' } } },
      { id: 's2', op: 'say', text: '{s1.count}' },
    ]), ctx({ entries: [atStart, atEnd] }))
    expect(run.reply).toBe('1')
  })

  it('tags: an empty tag is a problem, case-insensitive duplicates and full tag lists are skipped', () => {
    const empty = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['uber'] } },
      { id: 's2', op: 'add_tag', entries: '$s1', tag: '###' },
    ]), ctx())
    expect(empty.problems).toEqual(['That tag is empty.'])
    const full = Array.from({ length: 20 }, (_, i) => `t${i}`)
    const dupe = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['uber'] } },
      { id: 's2', op: 'add_tag', entries: '$s1', tag: 'Work' },
    ]), ctx({ entries: [{ ...uber, tags: ['work'] }, { ...uber, id: 'u2', tags: full }] }))
    expect(dupe.writes).toEqual([])
  })

  it('templates: unknown steps, fields and prototype keys read as a dash', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: {} },
      { id: 's2', op: 'say', text: '{s1.nope} {s7.count} {s1.constructor}' },
    ]), ctx())
    expect(run.reply).toBe('— — —')
  })

  it('converts other currencies to the primary one, JPY whole, missing rates as 0', () => {
    const yen = row({ id: 'y', amount: 1500, currency: 'JPY', merchant: 'RAMEN' })
    const usd = row({ id: 'u', amount: 1000, currency: 'USD', merchant: 'RAMEN' })
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['ramen'] } },
      { id: 's2', op: 'say', text: '{s1.total}' },
    ]), ctx({
      entries: [yen, usd],
      toPrimary: (amount, currency) => currency === 'JPY' ? amount * 56 : 0,   // ¥1 = ₹0.56; no USD rate
    }))
    expect(run.reply).toBe('₹840')
  })

  it('finds by an archived category name too (old entries still resolve)', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { category: 'Takeaway' } },
      { id: 's2', op: 'say', text: '{s1.count}' },
    ]), ctx({ entries: [row({ id: 'old', amount: 100, category_id: 'c-old' })] }))
    expect(run.reply).toBe('1')
  })

  it('toAssistantPlan returns the parsed plan with defaults applied', () => {
    const p = toAssistantPlan({ kind: 'assistant_plan', steps: [{ id: 's1', op: 'find_money', where: { category: '  Food ' } }] })
    expect(p?.steps[0]).toEqual({ id: 's1', op: 'find_money', where: { direction: 'out', category: 'Food' } })
  })
})

describe('runPlan — stage 3: people, tasks and notes', () => {
  const people = [{ id: 'p-arun', name: 'Arun' }, { id: 'p-priya', name: 'Priya' }, { id: 'p-old', name: 'Ravi', is_archived: 1 }]
  let n = 0
  const ids = () => `new-${++n}`
  const c3 = (over: Partial<PlanContext> = {}) => ctx({ people, newId: ids, ...over })

  it('paid_for: the person owes all of each found spend, as new shares', () => {
    n = 0
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'], period: THIS_MONTH } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'priya' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), c3())
    expect(run.problems).toEqual([])
    expect(run.writes[0]).toMatchObject({ label: 'Priya owes all of 1 entry', changes: [] })
    expect(run.writes[0].creates).toEqual([{
      kind: 'expense_share', entityId: 'new-1',
      payload: { money_entry_id: 'e-swiggy', person_id: 'p-priya', amount: 30000, settled_at: null, settled_account_id: null, note: null },
    }])
    expect(run.reply).toBe('Priya owes you ₹300 for 1 entry')
  })

  it('paid_for half, around shares that already exist, and later totals see the new share', () => {
    const shares: ShareLike[] = [{ id: 'old', money_entry_id: 'e-zomato', person_id: 'p-arun', amount: 5000 }]
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['zomato'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Priya', portion: 'half' },
      { id: 's3', op: 'total', of: '$s1' },
      { id: 's4', op: 'say', text: '{s3.total}' },
    ]), c3({ shares }))
    expect(run.writes[0].creates[0].payload).toMatchObject({ amount: 10000 })   // half of ₹200
    expect(run.reply).toBe('₹50')   // ₹200 − Arun's ₹50 − Priya's ₹100
  })

  it('paid_for skips spends the person already owes on, and refuses unknown or archived people', () => {
    const shares: ShareLike[] = [{ id: 'old', money_entry_id: 'e-swiggy', person_id: 'p-priya', amount: 30000 }]
    const again = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'], period: THIS_MONTH } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Priya' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), c3({ shares }))
    expect(again.writes).toEqual([])
    expect(again.reply).toBe('Nothing to change: Priya already owes on these')
    for (const name of ['Meera', 'Ravi']) {
      const run = runPlan(plan([
        { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
        { id: 's2', op: 'paid_for', entries: '$s1', person: name },
      ]), c3())
      expect(run.problems).toEqual([`There’s no person called “${name}”. Add them on the People page first.`])
    }
  })

  it('mark_repayment: found money in becomes that person paying you back, and owed sees it', () => {
    const credit = row({ id: 'c-arun', direction: 'in', amount: 20000, merchant: 'ARUN KUMAR S', source: 'email' })
    const shares: ShareLike[] = [{ id: 'sh', money_entry_id: 'e-uber', person_id: 'p-arun', amount: 25000 }]
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { direction: 'in', text_any: ['arun'] } },
      { id: 's2', op: 'mark_repayment', entries: '$s1', person: 'Arun' },
      { id: 's3', op: 'owed', person: 'Arun' },
      { id: 's4', op: 'say', text: '{s2.summary}. {s3.summary}.' },
    ]), c3({ entries: [uber, credit], shares }))
    expect(run.writes[0]).toMatchObject({ label: 'Count 1 credit as Arun paying you back' })
    expect(run.writes[0].changes).toEqual([{ entryId: 'c-arun', field: 'settles_person_id', from: null, to: 'p-arun' }])
    expect(run.reply).toBe('Counted 1 credit as Arun paying you back. Arun owes you ₹50.')
  })

  it('mark_repayment only takes money in', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'mark_repayment', entries: '$s1', person: 'Arun' },
    ]), c3())
    expect(run.problems).toEqual(['A repayment is money coming in: find it with direction "in".'])
  })

  it('owed: one person, or everyone, in the primary currency', () => {
    const shares: ShareLike[] = [
      { id: 'a', money_entry_id: 'e-uber', person_id: 'p-arun', amount: 25000 },
      { id: 'b', money_entry_id: 'e-zomato', person_id: 'p-priya', amount: 5000 },
    ]
    const run = runPlan(plan([
      { id: 's1', op: 'owed' },
      { id: 's2', op: 'owed', person: 'Priya' },
      { id: 's3', op: 'owed', person: 'Arun' },
      { id: 's4', op: 'say', text: '{s1.summary} | {s2.total} | {s3.summary}' },
    ]), c3({ shares, entries: [swiggy, zomato, swiggyOld, uber, salary] }))
    expect(run.reply).toBe('People owe you ₹300: Arun ₹250, Priya ₹50 | ₹50 | Arun owes you ₹250')
    const none = runPlan(plan([{ id: 's1', op: 'owed' }]), c3())
    expect(none.reply).toBe('Nobody owes you anything')
  })

  it('create_task and create_note are previewed like any change', () => {
    n = 0
    const run = runPlan(plan([
      { id: 's1', op: 'create_task', title: 'Ask Arun about the rent', due: '2026-11-29T04:30:00.000Z' },
      { id: 's2', op: 'create_note', body: 'Priya pays the dinner back next week', title: 'Dinner' },
      { id: 's3', op: 'say', text: '{s1.summary}. {s2.summary}.' },
    ]), c3({ source: 'voice' }))
    expect(run.writes.map(w => w.label)).toEqual(['Add task “Ask Arun about the rent”, due 29 Nov 2026', 'Save note “Dinner”'])
    expect(run.writes[0].creates[0]).toEqual({
      kind: 'task', entityId: 'new-1',
      payload: { title: 'Ask Arun about the rent', due_at: '2026-11-29T04:30:00.000Z', priority: 'medium', completed_at: null, source: 'voice', raw_input: null, tags: [] },
    })
    expect(run.writes[1].creates[0]).toEqual({
      kind: 'note', entityId: 'new-2',
      payload: { title: 'Dinner', body: 'Priya pays the dinner back next week', tags: [], occurred_at: NOW, source: 'voice' },
    })
    expect(run.reply).toBe('Added task “Ask Arun about the rent”. Saved note “Dinner”.')
  })

  it('mark_repayment leaves a credit that matches a repayment recorded by hand, so it is not counted twice', () => {
    const byHand = row({ id: 'r-hand', direction: 'in', amount: 20000, description: 'Arun paid me back', source: 'voice', settles_person_id: 'p-arun', occurred_at: '2026-11-20T10:00:00.000Z' })
    const credit = row({ id: 'c-arun', direction: 'in', amount: 20000, merchant: 'ARUN KUMAR S', source: 'email', occurred_at: '2026-11-21T10:00:00.000Z' })
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { direction: 'in', text_any: ['arun'] } },
      { id: 's2', op: 'mark_repayment', entries: '$s1', person: 'Arun' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), c3({ entries: [byHand, credit] }))
    expect(run.writes).toEqual([])
    expect(run.reply).toBe('Nothing to change: 1 credit matches a repayment you recorded by hand; merge it in Needs you')
  })

  it('paid_for needs money going out, and says when nothing is left to share', () => {
    const wrong = runPlan(plan([
      { id: 's1', op: 'find_money', where: { direction: 'in', text_any: ['salary'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Priya' },
    ]), c3())
    expect(wrong.problems).toEqual(['Paying for someone is money going out: find it with direction "out".'])
    const full: ShareLike[] = [{ id: 'old', money_entry_id: 'e-uber', person_id: 'p-arun', amount: 25000 }]
    const none = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['uber'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Priya' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), c3({ shares: full }))
    expect(none.reply).toBe('Nothing to change: nothing left to share on these')
  })

  it('paid_for keeps shares in the entry currency and converts only the reply', () => {
    n = 0
    const usd = row({ id: 'e-usd', amount: 1001, currency: 'USD', merchant: 'AWS' })
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['aws'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Arun', portion: 'half' },
      { id: 's3', op: 'say', text: '{s2.summary}' },
    ]), c3({ entries: [usd], toPrimary: (a, c) => (c === 'USD' ? a * 80 : a) }))
    expect(run.writes[0].creates[0].payload).toMatchObject({ amount: 500 })   // half of $10.01, rounded down
    expect(run.reply).toBe('Arun owes you ₹400 for 1 entry')
  })

  it('owed never answers for a deleted person who shares a live person’s name', () => {
    const twinPeople = [{ id: 'p-gone', name: 'Arun', deleted_at: '2026-11-01T00:00:00.000Z' }, { id: 'p-arun', name: 'Arun' }]
    const shares: ShareLike[] = [{ id: 'a', money_entry_id: 'e-uber', person_id: 'p-arun', amount: 25000 }]
    const run = runPlan(plan([
      { id: 's1', op: 'owed', person: 'arun' },
      { id: 's2', op: 'say', text: '{s1.summary}' },
    ]), c3({ people: twinPeople, shares, entries: [uber] }))
    expect(run.reply).toBe('Arun owes you ₹250')
  })

  it('a task counts as a change step: a fourth one is refused', () => {
    expect(() => plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'add_tag', entries: '$s1', tag: 'a' },
      { id: 's3', op: 'add_tag', entries: '$s1', tag: 'b' },
      { id: 's4', op: 'add_tag', entries: '$s1', tag: 'c' },
      { id: 's5', op: 'create_task', title: 'One more' },
    ])).toThrow()
  })

  it('typed requests mark new tasks and notes manual (the default)', () => {
    const run = runPlan(plan([
      { id: 's1', op: 'create_task', title: 'Call the bank' },
      { id: 's2', op: 'create_note', body: 'Bank said Tuesday' },
    ]), c3())
    expect(run.writes.map(w => (w.creates[0].payload as { source: string }).source)).toEqual(['manual', 'manual'])
  })

  it('a due time with an offset is accepted and stored as UTC, not a rejected plan', () => {
    const p = plan([{ id: 's1', op: 'create_task', title: 'Ask Arun', due: '2026-11-29T09:00:00+05:30' }])
    expect(p.steps[0]).toMatchObject({ due: '2026-11-29T03:30:00.000Z' })
    const withPeriod = plan([{ id: 's1', op: 'find_money', where: { period: { from: '2026-11-01T00:00:00+05:30', to: '2026-12-01T00:00:00+05:30', label: 'November' } } }])
    expect(withPeriod.steps[0]).toMatchObject({ where: { period: { from: '2026-10-31T18:30:00.000Z', to: '2026-11-30T18:30:00.000Z' } } })
    expect(() => plan([{ id: 's1', op: 'create_task', title: 'x', due: 'next sunday' }])).toThrow()
  })

  it('paid_for says "part of" when other shares leave less than asked', () => {
    const shares: ShareLike[] = [{ id: 'old', money_entry_id: 'e-zomato', person_id: 'p-arun', amount: 15000 }]
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['zomato'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Priya', portion: 'half' },
    ]), c3({ shares }))
    expect(run.writes[0].label).toBe('Priya owes part of 1 entry')
    expect(run.writes[0].creates[0].payload).toMatchObject({ amount: 5000 })   // ₹200 − Arun's ₹150 leaves ₹50, under half
  })

  it('new shares count toward the whole-plan change cap', () => {
    const many = Array.from({ length: PLAN_MAX_CHANGES + 1 }, (_, i) => row({ id: `m${i}`, amount: 100, merchant: 'SWIGGY' }))
    const run = runPlan(plan([
      { id: 's1', op: 'find_money', where: { text_any: ['swiggy'] } },
      { id: 's2', op: 'paid_for', entries: '$s1', person: 'Arun' },
    ]), c3({ entries: many }))
    expect(run.problems[0]).toMatch(/^That would make 201 changes/)
  })
})

describe('runPlan — payday months', () => {
  // November as a payday month runs from Fri 30 Oct (last working day of October) to 29 Nov.
  const lateOct = row({ id: 'e-late-oct', amount: 10000, merchant: 'BIGBASKET', occurred_at: '2026-10-30T10:00:00.000Z', category_id: 'c-food' })
  const months = makePeriodCalendar('payday')

  it('reads a calendar "this month" from the model as the payday month', () => {
    const find = plan([{ id: 's1', op: 'find_money', where: { text_any: ['bigbasket'], period: THIS_MONTH } }])
    expect(runPlan(find, ctx({ entries: [lateOct] })).reply).not.toContain('₹100')
    expect(runPlan(find, ctx({ entries: [lateOct], months })).reply).toBe('1 entry, ₹100')
  })

  it('reads "this month so far" (the 1st up to now) as the payday month so far', () => {
    const soFar = { from: THIS_MONTH.from, to: NOW, label: 'this month so far' }
    const find = plan([{ id: 's1', op: 'find_money', where: { text_any: ['bigbasket'], period: soFar } }])
    expect(runPlan(find, ctx({ entries: [lateOct] })).reply).not.toContain('₹100')
    expect(runPlan(find, ctx({ entries: [lateOct], months })).reply).toBe('1 entry, ₹100')
  })

  it('counts budgets over the payday month', () => {
    const status = plan([{ id: 's1', op: 'budget_status', category: 'Food' }])
    expect(runPlan(status, ctx({ entries: [lateOct] })).reply).toBe('Food: ₹0 of ₹1,000 this month, ₹1,000 left')
    expect(runPlan(status, ctx({ entries: [lateOct], months })).reply).toBe('Food: ₹100 of ₹1,000 this month, ₹900 left')
  })
})
