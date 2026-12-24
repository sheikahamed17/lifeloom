import { describe, it, expect, vi, afterEach } from 'vitest'
import { callReceiptApiStreaming, ReceiptDisabledInDemoError } from '@/lib/receipt-sse'

afterEach(() => vi.unstubAllGlobals())

describe('callReceiptApiStreaming in the demo', () => {
  it('throws ReceiptDisabledInDemoError on 403 disabled_in_demo, so the button does not queue a retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'disabled_in_demo' }), { status: 403, headers: { 'content-type': 'application/json' } })))
    await expect(callReceiptApiStreaming(new Blob(['x']), () => {})).rejects.toBeInstanceOf(ReceiptDisabledInDemoError)
  })

  it('still returns null for any other failed response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429 })))
    await expect(callReceiptApiStreaming(new Blob(['x']), () => {})).resolves.toBeNull()
  })
})
