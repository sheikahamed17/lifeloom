import { describe, it, expect } from 'vitest'
import { focusOrder, keepRowFocus, focusRow } from '@/lib/row-focus'

describe('focusOrder', () => {
  it('tries the next rows first, then the earlier ones nearest first', () => {
    expect(focusOrder(['a', 'b', 'c', 'd'], 'b')).toEqual(['c', 'd', 'a'])
  })
  it('falls back to the row before when the last row goes', () => {
    expect(focusOrder(['a', 'b', 'c'], 'c')).toEqual(['b', 'a'])
  })
  it('has nothing to offer for the only row', () => {
    expect(focusOrder(['a'], 'a')).toEqual([])
  })
  it('has nothing to offer for a row it cannot find', () => {
    expect(focusOrder(['a', 'b'], 'x')).toEqual([])
  })
})

describe('without a DOM', () => {
  it('does nothing rather than throw', () => {
    expect(() => keepRowFocus('a', 'menu')).not.toThrow()
    expect(focusRow('a', 'check')).toBe(false)
  })
})
