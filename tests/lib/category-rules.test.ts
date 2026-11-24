import { describe, it, expect } from 'vitest'
import {
  MAX_RULE_MERCHANTS, mergedRuleMerchants, planAlwaysFile, ruleCategory, ruleMerchants,
  withoutRuleMerchant, withRuleMerchant, type RuleCategory,
} from '@/lib/category-rules'

const cat = (id: string, name: string, over: Partial<RuleCategory> = {}): RuleCategory => ({
  id, name, kind: 'spend', sort_order: 0, is_archived: 0, deleted_at: null, match_merchants: null, ...over,
})
const list = (...m: string[]) => JSON.stringify(m)

describe('ruleMerchants', () => {
  it('reads the stored list and tolerates empty or damaged values', () => {
    expect(ruleMerchants(list('INDBAZAAR', 'ZOMATO'))).toEqual(['INDBAZAAR', 'ZOMATO'])
    expect(ruleMerchants(null)).toEqual([])
    expect(ruleMerchants('not json')).toEqual([])
    expect(ruleMerchants('{"a":1}')).toEqual([])
    expect(ruleMerchants(JSON.stringify(['OK', 3, ' - ', null]))).toEqual(['OK'])
  })
})

describe('withRuleMerchant / withoutRuleMerchant', () => {
  it('adds a merchant once, however the alert spells it', () => {
    const one = withRuleMerchant(null, ' INDBAZAAR ')
    expect(one).toBe(list('INDBAZAAR'))
    expect(withRuleMerchant(one, 'Ind Bazaar')).toBeNull()
    expect(withRuleMerchant(one, '  ')).toBeNull()
  })

  it('keeps the newest twenty, each at most forty characters', () => {
    let stored: string | null = null
    for (let i = 0; i < MAX_RULE_MERCHANTS + 2; i++) stored = withRuleMerchant(stored, `SHOP ${i}`) ?? stored
    const kept = ruleMerchants(stored)
    expect(kept).toHaveLength(MAX_RULE_MERCHANTS)
    expect(kept[0]).toBe('SHOP 2')
    expect(ruleMerchants(withRuleMerchant(null, 'X'.repeat(80)))[0]).toHaveLength(40)
    expect(withRuleMerchant(stored, 'Y'.repeat(80))!.length).toBeLessThanOrEqual(1000)
  })

  it('removes by merchant, null when nothing is left, undefined when it was not there', () => {
    expect(withoutRuleMerchant(list('INDBAZAAR', 'ZOMATO'), 'ind bazaar')).toBe(list('ZOMATO'))
    expect(withoutRuleMerchant(list('INDBAZAAR'), 'INDBAZAAR')).toBeNull()
    expect(withoutRuleMerchant(list('ZOMATO'), 'INDBAZAAR')).toBeUndefined()
  })
})

describe('ruleCategory', () => {
  const groceries = cat('c-groc', 'Groceries', { match_merchants: list('INDBAZAAR') })
  const food = cat('c-food', 'Food', { sort_order: 1, match_merchants: list('ZOMATO') })
  const salary = cat('c-sal', 'Salary', { kind: 'income', match_merchants: list('ACME CORP') })

  it('files a merchant under the category that has its rule', () => {
    expect(ruleCategory('IND-BAZAAR', 'out', [groceries, food, salary])?.id).toBe('c-groc')
    expect(ruleCategory('ACME CORP', 'in', [groceries, food, salary])?.id).toBe('c-sal')
    expect(ruleCategory('SWIGGY', 'out', [groceries, food, salary])).toBeNull()
    expect(ruleCategory(null, 'out', [groceries])).toBeNull()
  })

  it('only files money out under spend and money in under income', () => {
    expect(ruleCategory('INDBAZAAR', 'in', [groceries])).toBeNull()
    expect(ruleCategory('ACME CORP', 'out', [salary])).toBeNull()
  })

  it('ignores archived and deleted categories', () => {
    expect(ruleCategory('INDBAZAAR', 'out', [{ ...groceries, is_archived: 1 }])).toBeNull()
    expect(ruleCategory('INDBAZAAR', 'out', [{ ...groceries, deleted_at: 'x' }])).toBeNull()
  })

  it('treats same-name copies as one, and two different categories as a tie', () => {
    const copy = cat('c-groc-2', 'groceries ', { sort_order: 5, match_merchants: list('INDBAZAAR') })
    expect(ruleCategory('INDBAZAAR', 'out', [copy, groceries])?.id).toBe('c-groc')
    const other = cat('c-house', 'Household', { match_merchants: list('INDBAZAAR') })
    expect(ruleCategory('INDBAZAAR', 'out', [groceries, other])).toBeNull()
  })
})

describe('planAlwaysFile', () => {
  it('adds the merchant to the target and takes it off other categories of that kind', () => {
    const target = cat('c-groc', 'Groceries', { match_merchants: list('FRESH') })
    const other = cat('c-house', 'Household', { is_archived: 1, match_merchants: list('IND BAZAAR', 'DMART') })
    const income = cat('c-inc', 'Refunds', { kind: 'income', match_merchants: list('INDBAZAAR') })
    expect(planAlwaysFile('INDBAZAAR', target, [target, other, income])).toEqual([
      { id: 'c-groc', before: list('FRESH'), after: list('FRESH', 'INDBAZAAR') },
      { id: 'c-house', before: list('IND BAZAAR', 'DMART'), after: list('DMART') },
    ])
  })

  it('changes nothing when the rule is already there', () => {
    const target = cat('c-groc', 'Groceries', { match_merchants: list('INDBAZAAR') })
    expect(planAlwaysFile('Ind Bazaar', target, [target])).toEqual([])
  })
})

describe('mergedRuleMerchants', () => {
  it('moves the source rules onto the target, or null when there is nothing new', () => {
    const source = cat('a', 'Grocery', { match_merchants: list('INDBAZAAR', 'FRESH') })
    const target = cat('b', 'Groceries', { match_merchants: list('FRESH') })
    expect(mergedRuleMerchants(source, target)).toBe(list('FRESH', 'INDBAZAAR'))
    expect(mergedRuleMerchants(cat('a', 'A'), target)).toBeNull()
    expect(mergedRuleMerchants({ ...source, match_merchants: list('FRESH') }, target)).toBeNull()
  })
})
