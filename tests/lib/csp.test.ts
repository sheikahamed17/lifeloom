import { describe, expect, it } from 'vitest'
import { makeNonce, needsPageCsp, pageCsp } from '@/lib/csp'

describe('page CSP', () => {
  it('allows scripts only with the nonce, never any inline script', () => {
    const csp = pageCsp('abc123')
    const script = csp.split('; ').find(d => d.startsWith('script-src'))!
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'")
    expect(script).not.toContain('unsafe-inline')
    expect(script).not.toContain('unsafe-eval')
  })

  it("adds 'unsafe-eval' only in dev", () => {
    expect(pageCsp('n', true)).toContain("'unsafe-eval'")
  })

  it('keeps the framing, plugin, base and form locks', () => {
    const csp = pageCsp('n')
    for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) expect(csp).toContain(d)
  })

  it('makes a different, unguessable nonce each time', () => {
    const a = makeNonce(), b = makeNonce()
    expect(a).not.toBe(b)
    expect(atob(a)).toHaveLength(16)
  })

  it('applies to pages only', () => {
    expect(needsPageCsp('/app')).toBe(true)
    expect(needsPageCsp('/settings/security')).toBe(true)
    expect(needsPageCsp('/')).toBe(true)
    expect(needsPageCsp('/api/sync')).toBe(false)
    expect(needsPageCsp('/sw.js')).toBe(false)
    expect(needsPageCsp('/icons/icon-192.png')).toBe(false)
  })
})
