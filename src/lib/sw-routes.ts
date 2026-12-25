// What the service worker may keep from the app's own API (src/app/sw.ts).
//
// Serwist's defaultCache stores every same-origin GET /api/* for a day, and its
// image rule (any path ending .png/.jpg…) caught receipts for 30 days, served
// from the cache even online. After signing out, anyone using the browser could
// still open receipts, preferences and pending notification text. So the API
// goes to the network only, except the two reads the app needs to work offline:
// exchange rates (public data) and your preferences (primary currency, time
// zone). Those are kept in one cache, which signing out deletes
// (src/lib/sign-out.ts).

/** The only runtime cache API responses are kept in. */
export const OFFLINE_API_CACHE = 'lifeloom-api'

const OFFLINE_READS = new Set(['/api/fx/rates', '/api/user-prefs'])

/** How the service worker treats a same-origin request to `pathname`; null for anything outside /api/. */
export function apiCachePolicy(pathname: string): 'offline-copy' | 'network-only' | null {
  if (!pathname.startsWith('/api/')) return null
  return OFFLINE_READS.has(pathname) ? 'offline-copy' : 'network-only'
}

/** Caches signing out deletes: everything but the precache (the app's own public build files). */
export function isPrivateCache(name: string): boolean {
  return !name.includes('precache')
}

// The app shell: what a cold start offline needs. Serwist's defaultCache keeps
// pages and scripts for 24 hours, after which they no longer count, so the app
// would not open offline a day after its last online visit. These rules run
// before it and keep the shell for 30 days instead. Pages are fetched from the
// network first, so a newer deploy replaces them whenever you're online;
// /_next/static/ files carry a content hash in their name, so a stored copy
// never goes stale. All of these are deleted by signing out (isPrivateCache).

/** Built files under /_next/static/ (scripts, styles, fonts). */
export const SHELL_STATIC_CACHE = 'lifeloom-static'
/** Pages, and the RSC payloads client-side navigation fetches. */
export const SHELL_PAGES_CACHE = 'lifeloom-pages'
/** How long the shell is kept without being refetched. */
export const SHELL_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export interface ShellRequest {
  pathname: string
  sameOrigin: boolean
  /** Request.mode: 'navigate' for a page load. */
  mode: string
  /** The RSC request header: '1' for a client-side navigation's payload. */
  rsc: string | null
}

/** Which shell cache a request belongs to; null leaves it to the other rules. */
export function shellCachePolicy(req: ShellRequest): 'static' | 'page' | null {
  if (!req.sameOrigin || req.pathname.startsWith('/api/')) return null
  if (req.pathname.startsWith('/_next/static/')) return 'static'
  if (req.mode === 'navigate' || req.rsc === '1') return 'page'
  return null
}
