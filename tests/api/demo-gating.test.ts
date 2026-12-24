import { describe, it, expect, vi } from 'vitest'

// DEMO_MODE=true for this whole file.
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: { DB: null, DEMO_MODE: 'true' } }),
}))

const groqMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/agents/llm-client', () => ({ makeGroqClient: groqMock }))

import { getSession } from '@/lib/auth'
import { POST as pushSubscribe } from '@/app/api/push/subscribe/route'
import { POST as ingestToken } from '@/app/api/ingest/token/route'
import { POST as receipt } from '@/app/api/receipt/route'

const post = (body?: string) => new Request('https://demo/x', { method: 'POST', body: body ?? '{}' })

describe('DEMO_MODE=true auto-authenticates the fixed demo user (no login/signup)', () => {
  it('getSession returns the fixed demo user without any real sign-in', async () => {
    const s = await getSession(new Request('https://demo/x'))
    expect(s?.user?.id).toBe('demo-user')
  })
})

describe('DEMO_MODE=true disables sensitive endpoints (defense in depth)', () => {
  it('push subscribe → disabled_in_demo', async () => {
    const res = await pushSubscribe(post())
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error?: string }).error).toBe('disabled_in_demo')
  })

  it('ingest token → disabled_in_demo', async () => {
    const res = await ingestToken(post())
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error?: string }).error).toBe('disabled_in_demo')
  })

  it('receipt upload → disabled_in_demo, before any Groq call or R2 write', async () => {
    // A real JPEG header, so only the demo check can refuse it.
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1])], { type: 'image/jpeg' })
    const fd = new FormData()
    fd.append('image', jpeg, 'r.jpg')
    const res = await receipt(new Request('https://demo/api/receipt', { method: 'POST', body: fd }))
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error?: string }).error).toBe('disabled_in_demo')
    expect(groqMock).not.toHaveBeenCalled()
  })
})
