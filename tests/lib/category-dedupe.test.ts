import { describe, it, expect } from 'vitest'
import { categoryId, slugify, planCategoryDedupe, type DedupeCat } from '@/lib/category-dedupe'
import { DEFAULT_CATEGORIES } from '@/lib/seed-categories'

describe('slugify / categoryId', () => {
  it('slugifies names to lowercase dash-separated', () => {
    expect(slugify('Rent')).toBe('rent')
    expect(slugify('Food & Drink')).toBe('food-drink')
    expect(slugify('  Bills  ')).toBe('bills')
  })
  it('categoryId is deterministic per user+name', () => {
    expect(categoryId('u1', 'Rent')).toBe('cat-u1-rent')
    expect(categoryId('u1', 'Rent')).toBe(categoryId('u1', 'Rent'))
    expect(categoryId('u2', 'Rent')).toBe('cat-u2-rent')
  })
})

const cat = (id: string, name: string, kind: 'spend' | 'income' = 'spend', sort_order = 0): DedupeCat =>
  ({ id, name, kind, icon: '🏠', sort_order })

const DEFAULTS = DEFAULT_CATEGORIES
const empty = { canonical: [], remap: {}, tombstones: [], ruleUpdates: [] }

describe('planCategoryDedupe', () => {
  const u = 'u1'
  const plan = (cats: DedupeCat[]) => planCategoryDedupe(cats, u, DEFAULTS)

  it('folds copies of a default into a new canonical category; a default with one copy is left alone', () => {
    const p = plan([cat('r1', 'Rent', 'spend', 2), cat('r2', 'Rent', 'spend', 2), cat('f1', 'Food', 'spend', 0)])
    expect(p.remap).toEqual({ r1: 'cat-u1-rent', r2: 'cat-u1-rent' })
    expect(p.tombstones.sort()).toEqual(['r1', 'r2'])
    expect(p.canonical).toEqual([{ id: 'cat-u1-rent', name: 'Rent', kind: 'spend', icon: '🏠', sort_order: 2, color: null, is_archived: 0, match_merchants: null }])
  })

  it('is idempotent — an already-canonical category is left alone', () => {
    expect(plan([cat('cat-u1-rent', 'Rent', 'spend', 2)])).toEqual(empty)
  })

  it('when the canonical already exists alongside copies, folds them into it without re-creating it', () => {
    const p = plan([cat('cat-u1-rent', 'Rent', 'spend', 2), cat('r2', 'Rent', 'spend', 2)])
    expect(p.remap).toEqual({ r2: 'cat-u1-rent' })
    expect(p.tombstones).toEqual(['r2'])
    expect(p.canonical).toEqual([])
  })

  it('leaves alone anything that is not a copy of a default', () => {
    // Your own categories, even two of the same name: merge those yourself in Settings.
    expect(plan([cat('p1', 'Pets'), cat('p2', 'Pets')])).toEqual(empty)
    // Names that differ only in case or punctuation from each other or from a default.
    expect(plan([cat('a', 'Eating out'), cat('b', 'Eating Out!')])).toEqual(empty)
    expect(plan([cat('cat-u1-rent', 'Rent'), cat('r2', 'rent')])).toEqual(empty)
    // A renamed default.
    expect(plan([cat('cat-u1-food', 'Dining'), cat('d1', 'Dining')])).toEqual(empty)
  })

  it('never merges a spend and an income category that share a name', () => {
    // Gift is an income default; spend "Gift" categories are yours.
    expect(plan([cat('cat-u1-gift', 'Gift', 'income'), cat('g1', 'Gift', 'spend'), cat('g2', 'Gift', 'spend')])).toEqual(empty)
    const p = plan([cat('s1', 'Gift', 'spend'), cat('s2', 'Gift', 'spend'), cat('i1', 'Gift', 'income'), cat('i2', 'Gift', 'income')])
    expect(p.canonical.map(c => [c.id, c.kind])).toEqual([['cat-u1-gift', 'income']])
    expect(p.tombstones.sort()).toEqual(['i1', 'i2'])
  })

  it('never folds copies into a renamed default that holds the canonical id', () => {
    // You renamed Food to Dining, then two devices each added a "Food".
    const p = plan([cat('cat-u1-food', 'Dining'), cat('f2', 'Food'), cat('f1', 'Food')])
    expect(p.remap).toEqual({ f2: 'f1' }) // onto the copy with the smallest id
    expect(p.tombstones).toEqual(['f2'])
    expect(p.canonical).toEqual([])
  })

  it('keeps the copies’ colour, and archived only when every copy is', () => {
    const r1 = { ...cat('r1', 'Rent'), color: null, is_archived: 1 }
    const r2 = { ...cat('r2', 'Rent'), color: '#c2410c', is_archived: 1 }
    expect(plan([r1, r2]).canonical[0]).toMatchObject({ color: '#c2410c', is_archived: 1 })
    expect(plan([r1, { ...r2, is_archived: 0 }]).canonical[0]).toMatchObject({ is_archived: 0 })
  })

  it('empty input → empty plan', () => {
    expect(plan([])).toEqual(empty)
  })

  it('carries "always file" merchants onto the survivor, created or already there', () => {
    const shop = { ...cat('s1', 'Shopping', 'spend', 4), match_merchants: '["AMAZON"]' }
    const shop2 = { ...cat('s2', 'Shopping', 'spend', 4), match_merchants: '["FLIPKART","AMAZON"]' }
    const created = plan([shop, shop2])
    expect(created.canonical).toEqual([{ id: 'cat-u1-shopping', name: 'Shopping', kind: 'spend', icon: '🏠', sort_order: 4, color: null, is_archived: 0, match_merchants: '["AMAZON","FLIPKART"]' }])
    expect(created.ruleUpdates).toEqual([])

    const canon = { ...cat('cat-u1-shopping', 'Shopping', 'spend', 4), match_merchants: '["MYNTRA"]' }
    const folded = plan([canon, shop, shop2])
    expect(folded.canonical).toEqual([])
    expect(folded.ruleUpdates).toEqual([{ id: 'cat-u1-shopping', match_merchants: '["MYNTRA","AMAZON","FLIPKART"]' }])
    // Nothing new to carry: no update.
    expect(plan([{ ...canon, match_merchants: '["AMAZON"]' }, shop]).ruleUpdates).toEqual([])
  })
})
