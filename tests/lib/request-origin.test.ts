import { describe, it, expect } from 'vitest'
import { isCrossSiteWrite } from '@/lib/request-origin'

const base = { method: 'POST', pathname: '/api/sync', host: 'lifeloom.example.dev', origin: null as string | null, secFetchSite: null as string | null }

describe('isCrossSiteWrite', () => {
  it('allows the app’s own writes', () => {
    expect(isCrossSiteWrite({ ...base, origin: 'https://lifeloom.example.dev', secFetchSite: 'same-origin' })).toBe(false)
    expect(isCrossSiteWrite({ ...base, origin: 'https://LIFELOOM.example.dev' })).toBe(false)
    // The browser's own same-origin verdict wins over a Host a proxy rewrote.
    expect(isCrossSiteWrite({ ...base, host: 'internal:8787', origin: 'https://lifeloom.example.dev', secFetchSite: 'same-origin' })).toBe(false)
  })

  it('refuses writes from another site, a sibling subdomain or an opaque origin', () => {
    expect(isCrossSiteWrite({ ...base, secFetchSite: 'cross-site' })).toBe(true)
    expect(isCrossSiteWrite({ ...base, secFetchSite: 'same-site', origin: 'https://evil.example.dev' })).toBe(true)
    expect(isCrossSiteWrite({ ...base, origin: 'https://evil.example' })).toBe(true)
    expect(isCrossSiteWrite({ ...base, origin: 'null' })).toBe(true)
  })

  it('lets reads, non-API paths, server-to-server calls and the exempt routes through', () => {
    expect(isCrossSiteWrite({ ...base, method: 'GET', secFetchSite: 'cross-site' })).toBe(false)
    expect(isCrossSiteWrite({ ...base, pathname: '/app', secFetchSite: 'cross-site' })).toBe(false)
    expect(isCrossSiteWrite(base)).toBe(false)   // no Origin, no Sec-Fetch-Site: not a browser
    for (const pathname of ['/api/auth/sign-in/magic-link', '/api/ingest/sms', '/api/cron/budgets']) {
      expect(isCrossSiteWrite({ ...base, pathname, secFetchSite: 'cross-site', origin: 'https://evil.example' }), pathname).toBe(false)
    }
  })

  it('checks the cookie route that rotates the ingest token', () => {
    expect(isCrossSiteWrite({ ...base, pathname: '/api/ingest/token', secFetchSite: 'cross-site' })).toBe(true)
    expect(isCrossSiteWrite({ ...base, pathname: '/api/ingest/token', origin: 'https://evil.example' })).toBe(true)
    expect(isCrossSiteWrite({ ...base, pathname: '/api/ingest/token', secFetchSite: 'same-origin' })).toBe(false)
  })
})
