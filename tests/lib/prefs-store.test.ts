import { describe, it, expect } from 'vitest'
import { PREFS_KEY, parseStoredPrefs, readStoredPrefs, writeStoredPrefs } from '@/lib/prefs-store'

function memoryStore() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, m }
}

const prefs = { primary_currency: 'INR', tz: 'Asia/Kolkata', fx_overrides: { AED: 3.95 }, salary_reminder: false, payday_month: true }

describe('prefs-store', () => {
  it('round-trips the last confirmed settings', () => {
    const s = memoryStore()
    writeStoredPrefs(prefs, s)
    expect(readStoredPrefs(s)).toEqual(prefs)
  })

  it('uses a key that sign-out clears (it removes every "pulse…" key)', () => {
    expect(PREFS_KEY.startsWith('pulse')).toBe(true)
  })

  it('returns null for nothing stored, bad JSON or a foreign shape', () => {
    expect(parseStoredPrefs(null)).toBeNull()
    expect(parseStoredPrefs('{not json')).toBeNull()
    expect(parseStoredPrefs('{"tz":"UTC"}')).toBeNull()
  })

  it('keeps only true booleans and positive rates', () => {
    const p = parseStoredPrefs(JSON.stringify({ primary_currency: 'USD', tz: 'UTC', fx_overrides: { AED: -1, SGD: 1.4, X: 'y' }, payday_month: 'yes' }))
    expect(p).toEqual({ primary_currency: 'USD', tz: 'UTC', fx_overrides: { SGD: 1.4 }, salary_reminder: false, payday_month: false })
  })

  it('never throws when storage is missing or blocked', () => {
    expect(readStoredPrefs(null)).toBeNull()
    const blocked = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(readStoredPrefs(blocked)).toBeNull()
    expect(() => writeStoredPrefs(prefs, blocked)).not.toThrow()
  })
})
