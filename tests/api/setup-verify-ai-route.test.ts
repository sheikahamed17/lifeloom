import { describe, it, expect, vi, beforeEach } from 'vitest'

// /api/setup/verify-ai (security audit, 23 Nov 2026): open only while no account
// exists (the first-run wizard runs before sign-in); after that, owner only.
const state = { session: null as null | { user: { id: string } }, ownerExists: false, dbDown: false }

vi.mock('@/lib/auth', () => ({ getSession: vi.fn(async () => state.session) }))
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { DB: {} } }) }))   // no GROQ_API_KEY
vi.mock('@/lib/db', () => ({
  createDb: () => ({
    selectFrom: () => ({ select: () => ({ limit: () => ({ executeTakeFirst: async () => { if (state.dbDown) throw new Error('D1 down'); return state.ownerExists ? { id: 'owner' } : undefined } }) }) }),
  }),
}))

import { POST } from '@/app/api/setup/verify-ai/route'

const call = () => POST(new Request('http://x/api/setup/verify-ai', { method: 'POST' }))

describe('/api/setup/verify-ai', () => {
  beforeEach(() => { state.session = null; state.ownerExists = false; state.dbDown = false })

  it('answers anyone during first-run setup (no account yet)', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: false })
  })

  it('refuses an anonymous caller once an owner exists', async () => {
    state.ownerExists = true
    const res = await call()
    expect(res.status).toBe(401)
  })

  it('fails closed when the owner lookup fails (it used to treat that as "no owner yet")', async () => {
    state.dbDown = true
    const res = await call()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'unavailable' })
  })

  it('answers the signed-in owner', async () => {
    state.ownerExists = true
    state.session = { user: { id: 'owner' } }
    expect((await call()).status).toBe(200)
  })
})
