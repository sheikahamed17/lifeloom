import { describe, it, expect } from 'vitest'
import { migratedSqlite } from '../helpers/migrated-sqlite'
import { kyselyOverSqlite } from '../helpers/sqlite-kysely'
import { consumeRateLimit } from '@/lib/rate-limit'

function db() {
  return kyselyOverSqlite(migratedSqlite())
}

describe('consumeRateLimit (fixed window in D1)', () => {
  it('allows up to max requests per window, then refuses with a retry time', async () => {
    const d = db()
    const t = 1_000_000
    for (let i = 0; i < 3; i++) expect((await consumeRateLimit(d, 'k', { window: 10, max: 3 }, t + i)).allowed).toBe(true)
    const fourth = await consumeRateLimit(d, 'k', { window: 10, max: 3 }, t + 5000)
    expect(fourth).toEqual({ allowed: false, retryAfter: 5 })
  })

  it('starts a new window once the old one has passed', async () => {
    const d = db()
    for (let i = 0; i < 4; i++) await consumeRateLimit(d, 'k', { window: 10, max: 3 }, 1000)
    expect((await consumeRateLimit(d, 'k', { window: 10, max: 3 }, 1000 + 10_000)).allowed).toBe(true)
  })

  it('keys are independent', async () => {
    const d = db()
    for (let i = 0; i < 3; i++) await consumeRateLimit(d, 'a', { window: 10, max: 3 }, 1)
    expect((await consumeRateLimit(d, 'a', { window: 10, max: 3 }, 2)).allowed).toBe(false)
    expect((await consumeRateLimit(d, 'b', { window: 10, max: 3 }, 2)).allowed).toBe(true)
  })

  it('fails open when the database errors, so the owner is never locked out', async () => {
    const broken = { insertInto: () => { throw new Error('D1 down') } } as never
    expect(await consumeRateLimit(broken, 'k', { window: 10, max: 1 }, 1)).toEqual({ allowed: true, retryAfter: null })
  })
})
