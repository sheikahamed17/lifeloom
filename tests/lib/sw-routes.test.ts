import { describe, expect, it } from 'vitest'
import { apiCachePolicy, isPrivateCache, shellCachePolicy, SHELL_MAX_AGE_SECONDS, SHELL_PAGES_CACHE, SHELL_STATIC_CACHE } from '@/lib/sw-routes'

const req = (pathname: string, over: Partial<Parameters<typeof shellCachePolicy>[0]> = {}) =>
  shellCachePolicy({ pathname, sameOrigin: true, mode: 'cors', rsc: null, ...over })

describe('shellCachePolicy', () => {
  it('keeps built files under /_next/static/', () => {
    expect(req('/_next/static/chunks/app-1a2b.js')).toBe('static')
    expect(req('/_next/static/css/9f.css')).toBe('static')
    expect(req('/_next/static/media/font.woff2')).toBe('static')
  })

  it('keeps page loads and client-side navigation payloads', () => {
    expect(req('/app', { mode: 'navigate' })).toBe('page')
    expect(req('/settings/security', { mode: 'navigate' })).toBe('page')
    expect(req('/journal', { rsc: '1' })).toBe('page')
  })

  it('leaves the API, other origins and other requests to the other rules', () => {
    expect(req('/api/sync', { mode: 'navigate' })).toBeNull()
    expect(req('/api/fx/rates')).toBeNull()
    expect(req('/_next/static/chunks/x.js', { sameOrigin: false })).toBeNull()
    expect(req('/app', { mode: 'navigate', sameOrigin: false })).toBeNull()
    expect(req('/icons/icon-192.png')).toBeNull()
    expect(req('/app')).toBeNull()
  })

  it('keeps the shell for longer than a day', () => {
    expect(SHELL_MAX_AGE_SECONDS).toBeGreaterThan(24 * 60 * 60)
  })

  it('signing out deletes the shell caches too', () => {
    expect(isPrivateCache(SHELL_STATIC_CACHE)).toBe(true)
    expect(isPrivateCache(SHELL_PAGES_CACHE)).toBe(true)
    expect(apiCachePolicy('/app')).toBeNull()
  })
})
