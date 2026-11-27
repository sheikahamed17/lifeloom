import { describe, it, expect, vi, beforeEach } from 'vitest'
import Dexie from 'dexie'
import { db, resetDb } from '@/lib/dexie'
import { generateOp, applyLocalOp } from '@/lib/sync-client'
import { clearLocalData, unsyncedChangesBeforeSignOut } from '@/lib/sign-out'
import { apiCachePolicy, isPrivateCache, OFFLINE_API_CACHE } from '@/lib/sw-routes'

function memoryStorage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => { map.delete(k) },
    map,
  }
}

describe('clearLocalData', () => {
  beforeEach(async () => { if (!db.isOpen()) await db.open(); await resetDb() })

  it('deletes the local database, the private caches and the app’s own storage keys', async () => {
    await applyLocalOp(await generateOp({ entity_kind: 'note', entity_id: 'n1', op_type: 'create', payload: { body: 'A secret dinner' }, user_id: 'u1' }))
    expect(await db.note_entries.count()).toBe(1)

    const names = ['serwist-precache-v2-https://x/', OFFLINE_API_CACHE, 'apis', 'static-image-assets', 'others']
    const deleted: string[] = []
    const caches = { keys: async () => names, delete: async (n: string) => { deleted.push(n); return true } }
    const storage = memoryStorage({ 'pulse.pin': 'x', 'pulse-assistant-thread-u1': '[]', 'pulse.voiceAnswers': 'on', 'other-site-key': 'keep' })

    await clearLocalData({ caches, storage })

    expect((await Dexie.getDatabaseNames()).includes('pulse')).toBe(false)
    expect(deleted).toEqual([OFFLINE_API_CACHE, 'apis', 'static-image-assets', 'others'])
    expect([...storage.map.keys()]).toEqual(['other-site-key'])
  })

  it('carries on with the other steps when one fails', async () => {
    const storage = memoryStorage({ 'pulse.pin': 'x' })
    const caches = { keys: async () => { throw new Error('no caches') }, delete: async () => true }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await clearLocalData({ deleteDb: async () => { throw new Error('blocked') }, caches, storage })
    expect(storage.map.size).toBe(0)
    err.mockRestore()
  })
})

describe('unsyncedChangesBeforeSignOut', () => {
  beforeEach(async () => { if (!db.isOpen()) await db.open(); await resetDb() })

  it('counts changes still pending when the server can’t be reached', async () => {
    await applyLocalOp(await generateOp({ entity_kind: 'note', entity_id: 'n1', op_type: 'create', payload: { body: 'x' }, user_id: 'u1' }))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
    expect(await unsyncedChangesBeforeSignOut('u1')).toBe(1)
    fetchSpy.mockRestore()
  })

  it('is 0 once the server acknowledged everything', async () => {
    const op = await generateOp({ entity_kind: 'note', entity_id: 'n1', op_type: 'create', payload: { body: 'x' }, user_id: 'u1' })
    await applyLocalOp(op)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      server_hlc: op.hlc, new_ops_from_server: [], applied_ack: [op.id],
    })))
    expect(await unsyncedChangesBeforeSignOut('u1')).toBe(0)
    fetchSpy.mockRestore()
  })
})

describe('service worker API policy', () => {
  it('keeps only exchange rates and preferences for offline use; every other API response goes to the network only', () => {
    expect(apiCachePolicy('/api/fx/rates')).toBe('offline-copy')
    expect(apiCachePolicy('/api/user-prefs')).toBe('offline-copy')
    for (const p of ['/api/receipt/u/a1.png', '/api/push/pending', '/api/sync', '/api/auth/get-session', '/api/health']) {
      expect(apiCachePolicy(p), p).toBe('network-only')
    }
    expect(apiCachePolicy('/app')).toBeNull()
    expect(apiCachePolicy('/icons/icon-192.png')).toBeNull()
  })

  it('treats every cache but the precache as private', () => {
    expect(isPrivateCache('serwist-precache-v2-https://x/')).toBe(false)
    expect(isPrivateCache(OFFLINE_API_CACHE)).toBe(true)
    expect(isPrivateCache('static-image-assets')).toBe(true)
  })
})
