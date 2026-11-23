import { describe, it, expect, vi } from 'vitest'

// The paid AI endpoints refuse with 429 once the owner's per-user limit is used
// up (security audit, 23 Nov 2026). The limiter itself is tested on real SQLite
// in tests/lib/rate-limit.test.ts; here it is forced to "denied".
const consumeRateLimit = vi.fn(async () => ({ allowed: false, retryAfter: 42 }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig<typeof import('@/lib/rate-limit')>()), consumeRateLimit }))
vi.mock('@/lib/auth', () => ({ getSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { GROQ_API_KEY: 'test', DB: {} } }) }))
vi.mock('@/lib/db', () => ({ createDb: () => ({}) }))

describe('AI endpoints are rate limited per user', () => {
  it('/api/agent → 429 with Retry-After', async () => {
    const { POST } = await import('@/app/api/agent/route')
    const res = await POST(new Request('http://x/api/agent', { method: 'POST', body: JSON.stringify({ text: 'coffee 120' }) }))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('42')
    expect(consumeRateLimit).toHaveBeenCalledWith(expect.anything(), 'ai:agent:u1', expect.objectContaining({ window: 60 }))
  }, 30000)   // the first import of the agent route pulls in every agent module

  it('/api/voice → 429', async () => {
    const { POST } = await import('@/app/api/voice/route')
    const fd = new FormData()
    fd.append('audio', new Blob(['x'], { type: 'audio/webm' }), 'voice.webm')
    const res = await POST(new Request('http://x/api/voice', { method: 'POST', body: fd }))
    expect(res.status).toBe(429)
  })

  it('/api/voice refuses audio over 10 MB before anything else (413)', async () => {
    const { POST } = await import('@/app/api/voice/route')
    const fd = new FormData()
    fd.append('audio', new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: 'audio/webm' }), 'voice.webm')
    const res = await POST(new Request('http://x/api/voice', { method: 'POST', body: fd }))
    expect(res.status).toBe(413)
  })

  it('/api/insights/generate → 429', async () => {
    const { POST } = await import('@/app/api/insights/generate/route')
    const res = await POST(new Request('http://x/api/insights/generate', { method: 'POST' }))
    expect(res.status).toBe(429)
  })
})
