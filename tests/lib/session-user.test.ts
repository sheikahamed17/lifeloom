import { describe, it, expect } from 'vitest'
import { getSessionUser, SESSION_USER_KEY } from '@/lib/session-user'

function memoryStore(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v) },
    removeItem: (k: string) => { m.delete(k) },
    map: m,
  }
}
const owner = { id: 'u1', email: 'owner@example.com' }

describe('getSessionUser', () => {
  it('returns the signed-in user and remembers it on this device', async () => {
    const store = memoryStore()
    const res = await getSessionUser({ fetchSession: async () => ({ data: { user: { ...owner, name: 'x' } as never } }), store })
    expect(res.data?.user).toEqual(owner)
    expect(JSON.parse(store.map.get(SESSION_USER_KEY)!)).toEqual(owner)
  })

  it('offline (the request rejects): uses the last signed-in user, so the app still opens', async () => {
    const store = memoryStore({ [SESSION_USER_KEY]: JSON.stringify(owner) })
    const res = await getSessionUser({ fetchSession: async () => { throw new TypeError('Failed to fetch') }, store })
    expect(res.data?.user).toEqual(owner)
  })

  it('server unreachable (no status or a 5xx): uses the last signed-in user', async () => {
    const store = memoryStore({ [SESSION_USER_KEY]: JSON.stringify(owner) })
    expect((await getSessionUser({ fetchSession: async () => ({ data: null, error: { status: 0 } }), store })).data?.user).toEqual(owner)
    expect((await getSessionUser({ fetchSession: async () => ({ data: null, error: { status: 503 } }), store })).data?.user).toEqual(owner)
  })

  it('a real "not signed in" answer forgets the user, so the page goes to /login', async () => {
    const store = memoryStore({ [SESSION_USER_KEY]: JSON.stringify(owner) })
    expect((await getSessionUser({ fetchSession: async () => ({ data: null }), store })).data).toBeNull()
    expect(store.map.has(SESSION_USER_KEY)).toBe(false)
    // and later, offline, there is no one to fall back to
    expect((await getSessionUser({ fetchSession: async () => { throw new TypeError('offline') }, store })).data).toBeNull()
  })

  it('offline with nobody remembered (or a damaged entry): not signed in', async () => {
    expect((await getSessionUser({ fetchSession: async () => { throw new TypeError('offline') }, store: memoryStore() })).data).toBeNull()
    expect((await getSessionUser({ fetchSession: async () => { throw new TypeError('offline') }, store: memoryStore({ [SESSION_USER_KEY]: '{oops' }) })).data).toBeNull()
  })

  it('uses a key that signing out clears (it removes every "pulse…" key)', () => {
    expect(SESSION_USER_KEY.startsWith('pulse')).toBe(true)
  })
})
