import { db } from '@/lib/dexie'
import { getPendingOps, pushPullOnce } from '@/lib/sync-client'
import { isPrivateCache } from '@/lib/sw-routes'

// Signing out removes what this browser holds for the owner. Local-first means
// the whole history lives in IndexedDB, and the service worker kept API
// responses (receipts, preferences, notification text): after signing out,
// anyone using the browser could still read them.

/**
 * Sync once, then count the changes the server still hasn't got (offline, or
 * held back). Signing out deletes them from this device, so the caller asks first.
 */
export async function unsyncedChangesBeforeSignOut(userId: string | null): Promise<number> {
  if (userId) {
    try { await pushPullOnce({ userId }) } catch { /* offline: the count below says what's at stake */ }
  }
  return (await getPendingOps()).length
}

type Storage = Pick<globalThis.Storage, 'length' | 'key' | 'removeItem'>
type CacheList = { keys(): Promise<string[]>; delete(name: string): Promise<boolean> }

/**
 * Delete the local database, the service worker's runtime caches (the precache
 * holds only the app's public build files and stays) and the app's
 * localStorage keys (all start with "pulse": PIN, assistant thread, toggles).
 * Each step runs even if another fails.
 */
export async function clearLocalData(
  deps: { deleteDb?: () => Promise<void>; caches?: CacheList | null; storage?: Storage | null } = {},
): Promise<void> {
  const deleteDb = deps.deleteDb ?? (() => db.delete())
  const cacheList = deps.caches !== undefined ? deps.caches : (typeof caches !== 'undefined' ? caches : null)
  const storage = deps.storage !== undefined ? deps.storage : (typeof localStorage !== 'undefined' ? localStorage : null)

  try { await deleteDb() } catch (err) { console.error('[sign-out] could not delete the local database', err) }
  try {
    if (cacheList) for (const name of await cacheList.keys()) if (isPrivateCache(name)) await cacheList.delete(name)
  } catch (err) { console.error('[sign-out] could not clear caches', err) }
  try {
    if (storage) {
      const keys: string[] = []
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i)
        if (k?.startsWith('pulse')) keys.push(k)
      }
      for (const k of keys) storage.removeItem(k)
    }
  } catch { /* storage unavailable: nothing stored there */ }
}
