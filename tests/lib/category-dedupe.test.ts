import { describe, it, expect } from 'vitest'
import { categoryId, slugify, planCategoryDedupe, type DedupeCat } from '@/lib/category-dedupe'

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

describe('planCategoryDedupe', () => {
  const u = 'u1'

  it('collapses duplicate names to one canonical id + remaps + tombstones the rest', () => {
    const cats = [cat('r1', 'Rent', 'spend', 2), cat('r2', 'Rent', 'spend', 2), cat('f1', 'Food', 'spend', 0)]
    const plan = planCategoryDedupe(cats, u)
    expect(plan.remap).toEqual({ r1: 'cat-u1-rent', r2: 'cat-u1-rent' })
    expect(plan.tombstones.sort()).toEqual(['r1', 'r2'])
    expect(plan.canonical.map(c => c.id)).toEqual(['cat-u1-rent'])
    const rent = plan.canonical.find(c => c.id === 'cat-u1-rent')!
    expect(rent.name).toBe('Rent')
    expect(rent.kind).toBe('spend')
  })

  it('is idempotent — an already-canonical category is left alone', () => {
    const cats = [cat('cat-u1-rent', 'Rent', 'spend', 2)]
    const plan = planCategoryDedupe(cats, u)
    expect(plan.remap).toEqual({})
    expect(plan.tombstones).toEqual([])
    expect(plan.canonical).toEqual([])
  })

  it('when the canonical already exists alongside dupes, remaps dupes to it without re-creating it', () => {
    const cats = [cat('cat-u1-rent', 'Rent', 'spend', 2), cat('r2', 'Rent', 'spend', 2)]
    const plan = planCategoryDedupe(cats, u)
    expect(plan.remap).toEqual({ r2: 'cat-u1-rent' })
    expect(plan.tombstones).toEqual(['r2'])
    expect(plan.canonical).toEqual([]) // canonical already present — don't recreate
  })

  it('leaves a category alone when nothing else shares its name (custom, or a renamed default)', () => {
    const pets = cat('7f3a-uuid', 'Pets', 'spend', 9)
    const renamed = cat('cat-u1-food', 'Dining', 'spend', 0)
    expect(planCategoryDedupe([pets, renamed], u)).toEqual({ canonical: [], remap: {}, tombstones: [], ruleUpdates: [] })
    // Names that differ only in case or punctuation share a canonical id, so they still collapse.
    expect(planCategoryDedupe([cat('a', 'Eating out'), cat('b', 'Eating Out!')], u).tombstones.sort()).toEqual(['a', 'b'])
  })

  it('never merges a spend and an income category that share a name', () => {
    const empty = { canonical: [], remap: {}, tombstones: [], ruleUpdates: [] }
    // A spend "Gift" you added beside the income "Gift" default.
    expect(planCategoryDedupe([cat('cat-u1-gift', 'Gift', 'income'), cat('g1', 'Gift', 'spend')], u)).toEqual(empty)
    // Two spend copies still don't fold into the income category that holds the id.
    expect(planCategoryDedupe([cat('cat-u1-gift', 'Gift', 'income'), cat('g1', 'Gift', 'spend'), cat('g2', 'Gift', 'spend')], u)).toEqual(empty)
    // With no canonical yet, the first kind to collapse claims it; the other kind's copies are left as they are.
    const plan = planCategoryDedupe([cat('s1', 'Gift', 'spend'), cat('s2', 'Gift', 'spend'), cat('i1', 'Gift', 'income'), cat('i2', 'Gift', 'income')], u)
    expect(plan.canonical.map(c => [c.id, c.kind])).toEqual([['cat-u1-gift', 'spend']])
    expect(plan.remap).toEqual({ s1: 'cat-u1-gift', s2: 'cat-u1-gift' })
    expect(plan.tombstones.sort()).toEqual(['s1', 's2'])
  })

  it('empty input → empty plan', () => {
    expect(planCategoryDedupe([], u)).toEqual({ canonical: [], remap: {}, tombstones: [], ruleUpdates: [] })
  })

  it('carries "always file" merchants onto the canonical, created or already there', () => {
    const pets = { ...cat('p1', 'Pets', 'spend', 3), match_merchants: '["PETSHOP"]' }
    const pets2 = { ...cat('p2', 'Pets', 'spend', 3), match_merchants: '["VET CLINIC","PETSHOP"]' }
    const created = planCategoryDedupe([pets, pets2], u)
    expect(created.canonical).toEqual([{ id: 'cat-u1-pets', name: 'Pets', kind: 'spend', icon: '🏠', sort_order: 3, match_merchants: '["PETSHOP","VET CLINIC"]' }])
    expect(created.ruleUpdates).toEqual([])

    const canon = { ...cat('cat-u1-pets', 'Pets', 'spend', 3), match_merchants: '["DOGFOOD"]' }
    const folded = planCategoryDedupe([canon, pets, pets2], u)
    expect(folded.canonical).toEqual([])
    expect(folded.ruleUpdates).toEqual([{ id: 'cat-u1-pets', match_merchants: '["DOGFOOD","PETSHOP","VET CLINIC"]' }])
    // Nothing new to carry: no update.
    expect(planCategoryDedupe([{ ...canon, match_merchants: '["PETSHOP"]' }, pets], u).ruleUpdates).toEqual([])
  })
})
