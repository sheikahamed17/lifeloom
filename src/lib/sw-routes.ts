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
