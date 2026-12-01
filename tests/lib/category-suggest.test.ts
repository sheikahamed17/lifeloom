import { describe, it, expect } from 'vitest'
import { categorySuggester, fileAllLabel, fileAllText, merchantKey, reviewRows } from '@/lib/category-suggest'
import type { CategoryRow, MoneyEntryRow } from '@/lib/dexie'
import type { ReviewItem } from '@/lib/review-queue'

const cat = (id: string, name: string, over: Partial<CategoryRow> = {}): CategoryRow => ({
  id, user_id: 'u', name, kind: 'spend', icon: null, color: null, sort_order: 0, is_archived: 0,
  field_hlcs: {}, deleted_at: null, created_at: '', updated_at: '', ...over,
})
const GROCERIES = cat('c-groc', 'Groceries')
const FOOD = cat('c-food', 'Food', { sort_order: 1 })
const SALARY = cat('c-sal', 'Salary', { kind: 'income' })
const CATS = [GROCERIES, FOOD, SALARY]

let n = 0
const entry = (merchant: string | null, category_id: string | null, day: number, over: Partial<MoneyEntryRow> = {}): MoneyEntryRow => ({
  id: `e${++n}`, user_id: 'u', amount: 50000, currency: 'INR', direction: 'out', category_id, account_id: null,
  merchant, description: null, occurred_at: `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`, source: 'email',
  tags: [], raw_input: null, settles_person_id: null, field_hlcs: {}, created_at: '', updated_at: '', deleted_at: null,
  ...over,
} as MoneyEntryRow)

const fresh = (merchant: string, day = 20, over: Partial<MoneyEntryRow> = {}) => entry(merchant, null, day, over)

describe('merchantKey', () => {
  it('treats spacing, case and punctuation as the same shop, but not different words', () => {
    expect(merchantKey('INDBAZAAR')).toBe(merchantKey('Ind Bazaar'))
    expect(merchantKey('IND-BAZAAR.')).toBe('indbazaar')
    expect(merchantKey('Swiggy')).not.toBe(merchantKey('Swiggy Instamart'))
    expect(merchantKey('  ')).toBe('')
    expect(merchantKey(null)).toBe('')
  })
})

describe('categorySuggester', () => {
  it('suggests the category the last filings at that merchant agree on', () => {
    const history = [entry('INDBAZAAR', 'c-groc', 1), entry('IndBazaar', 'c-groc', 8)]
    const e = fresh('INDBAZAAR')
    expect(categorySuggester([...history, e], CATS)(e)?.id).toBe('c-groc')
  })

  it('needs at least two filings: one could be a slip', () => {
    const e = fresh('INDBAZAAR')
    expect(categorySuggester([entry('INDBAZAAR', 'c-groc', 1), e], CATS)(e)).toBeNull()
  })

  it('suggests nothing when the latest three disagree (Swiggy food vs Instamart groceries)', () => {
    const history = [entry('SWIGGY', 'c-food', 1), entry('SWIGGY', 'c-groc', 5), entry('SWIGGY', 'c-food', 9)]
    const e = fresh('SWIGGY')
    expect(categorySuggester([...history, e], CATS)(e)).toBeNull()
  })

  it('looks only at the latest three, so a habit that changed is followed', () => {
    const history = [entry('SWIGGY', 'c-groc', 1), entry('SWIGGY', 'c-food', 5), entry('SWIGGY', 'c-food', 9), entry('SWIGGY', 'c-food', 12)]
    const e = fresh('SWIGGY')
    expect(categorySuggester([...history, e], CATS)(e)?.id).toBe('c-food')
  })

  it('ignores deleted entries, repayments, other directions and unfiled entries', () => {
    const history = [
      entry('INDBAZAAR', 'c-groc', 1, { deleted_at: 'x' }),
      entry('INDBAZAAR', 'c-groc', 2, { settles_person_id: 'p1' }),
      entry('INDBAZAAR', 'c-sal', 3, { direction: 'in' }),
      entry('INDBAZAAR', null, 4),
      entry('INDBAZAAR', 'c-groc', 5),
    ]
    const e = fresh('INDBAZAAR')
    expect(categorySuggester([...history, e], CATS)(e)).toBeNull()
  })

  it('needs a merchant on the entry', () => {
    const e = entry(null, null, 20)
    expect(categorySuggester([entry(null, 'c-groc', 1), entry(null, 'c-groc', 2), e], CATS)(e)).toBeNull()
  })

  it('counts same-name copies as one category and suggests an active copy', () => {
    const old = cat('c-groc-old', 'groceries ', { deleted_at: 'x' })
    const history = [entry('INDBAZAAR', 'c-groc-old', 1), entry('INDBAZAAR', 'c-groc', 2), entry('INDBAZAAR', 'c-groc-old', 3)]
    const e = fresh('INDBAZAAR')
    expect(categorySuggester([...history, e], [old, ...CATS])(e)?.id).toBe('c-groc')
  })

  it('suggests nothing when the category is archived and has no active copy, or is unknown', () => {
    const archived = cat('c-arch', 'Old stuff', { is_archived: 1 })
    const e = fresh('SHOP')
    expect(categorySuggester([entry('SHOP', 'c-arch', 1), entry('SHOP', 'c-arch', 2), e], [archived, ...CATS])(e)).toBeNull()
    const e2 = fresh('SHOP2')
    expect(categorySuggester([entry('SHOP2', 'c-gone', 1), entry('SHOP2', 'c-gone', 2), e2], CATS)(e2)).toBeNull()
  })

  it('never suggests a spend category for money in', () => {
    const history = [entry('ACME', 'c-sal', 1, { direction: 'in' }), entry('ACME', 'c-sal', 2, { direction: 'in' })]
    const e = fresh('ACME', 20, { direction: 'in' })
    expect(categorySuggester([...history, e], CATS)(e)?.id).toBe('c-sal')
    const out = fresh('ACME')
    expect(categorySuggester([...history, out], CATS)(out)).toBeNull()
  })
})

describe('reviewRows', () => {
  const item = (e: MoneyEntryRow, over: Partial<ReviewItem> = {}): ReviewItem => ({ entry: e, needsCategory: true, cardLast4: null, ...over })
  const history = [entry('INDBAZAAR', 'c-groc', 1), entry('INDBAZAAR', 'c-groc', 2), entry('ZOMATO', 'c-food', 1), entry('ZOMATO', 'c-food', 2)]

  it('groups entries at one merchant with one suggestion, where the newest one was', () => {
    const z = fresh('ZOMATO', 22), a = fresh('INDBAZAAR', 21), other = fresh('UNKNOWN', 20), b = fresh('Ind Bazaar', 19)
    const items = [z, a, other, b].map(e => item(e))
    const rows = reviewRows(items, categorySuggester([...history, z, a, other, b], CATS))
    expect(rows.map(r => r.kind === 'group' ? `group:${r.items.map(i => i.entry.id).join(',')}` : `item:${r.item.entry.id}:${r.suggestion?.name ?? '-'}`))
      .toEqual([`item:${z.id}:Food`, `group:${a.id},${b.id}`, `item:${other.id}:-`])
  })

  it('keeps entries that need more than a category, and ones the caller keeps apart, on their own', () => {
    const a = fresh('INDBAZAAR', 21), b = fresh('INDBAZAAR', 20), c = fresh('INDBAZAAR', 19)
    const items = [item(a, { cardLast4: '5872' }), item(b), item(c)]
    const suggest = categorySuggester([...history, a, b, c], CATS)
    const rows = reviewRows(items, suggest, i => i.entry.id === b.id)
    expect(rows.map(r => r.kind)).toEqual(['item', 'item', 'item'])
    expect(rows.every(r => r.kind === 'item' && r.suggestion?.id === 'c-groc')).toBe(true)
  })

  it('lays an opened group out entry by entry, still with its suggestion', () => {
    const a = fresh('INDBAZAAR', 21), b = fresh('INDBAZAAR', 20)
    const items = [item(a), item(b)]
    const suggest = categorySuggester([...history, a, b], CATS)
    const [group] = reviewRows(items, suggest)
    expect(group.kind).toBe('group')
    const open = reviewRows(items, suggest, undefined, new Set([group.kind === 'group' ? group.key : '']))
    expect(open.map(r => r.kind === 'item' && r.suggestion?.name)).toEqual(['Groceries', 'Groceries'])
  })

  it('does not suggest for an entry that already has its category', () => {
    const a = fresh('INDBAZAAR', 21)
    const rows = reviewRows([item(a, { needsCategory: false, cardLast4: '5872' })], categorySuggester([...history, a], CATS))
    expect(rows).toEqual([{ kind: 'item', item: expect.anything(), suggestion: null }])
  })
})

describe('fileAllText / fileAllLabel', () => {
  it('names the action in the words the button shows', () => {
    expect(fileAllText(2, 'Groceries')).toBe('File all 2 as Groceries')
  })
  it('starts the accessible name with the visible text, so voice control matches it (WCAG 2.5.3)', () => {
    const label = fileAllLabel(2, 'Groceries', 'FRESH BASKET')
    expect(label.startsWith(fileAllText(2, 'Groceries'))).toBe(true)
    expect(label).toContain('FRESH BASKET')
  })
})
