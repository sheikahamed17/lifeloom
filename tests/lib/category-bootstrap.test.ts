import { describe, it, expect, beforeEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db, resetDb } from '@/lib/dexie'
import { applyLocalOp, generateOp } from '@/lib/sync-client'
import { serializeHlc } from '@/lib/hlc'
import { bootstrapCategories, keepBootstrapping } from '@/lib/category-bootstrap'
import { DEFAULT_CATEGORIES } from '@/lib/seed-categories'
import type { Op } from '@/types/ops'

const U = 'u1'
const DAY = 24 * 60 * 60 * 1000

/** An op another device wrote `daysAgo` days ago, as the server would hand it over. */
async function serverOp(daysAgo: number, entity_id: string, op_type: Op['op_type'], payload: Record<string, unknown>): Promise<Op> {
  const op = await generateOp({ entity_kind: 'category', entity_id, op_type, payload, user_id: U })
  return { ...op, device_id: 'other-phone', hlc: serializeHlc({ physicalMs: Date.now() - daysAgo * DAY, logical: 0, deviceId: 'other-phone' }) }
}

/** A sync that delivers `server` on its first call, like the first pull on a new device. */
function fakeSync(server: Op[]) {
  let delivered = false
  return vi.fn(async () => {
    if (delivered) return
    delivered = true
    for (const op of server) await applyLocalOp(op)
  })
}

describe('bootstrapCategories', () => {
  beforeEach(async () => { await resetDb() })

  it('on a new device, keeps the account’s renamed and deleted defaults instead of seeding over them', async () => {
    const server = [
      await serverOp(30, 'cat-u1-food', 'create', { name: 'Food', kind: 'spend', icon: '🍴', sort_order: 0 }),
      await serverOp(20, 'cat-u1-food', 'update', { name: 'Dining' }),
      await serverOp(30, 'cat-u1-misc', 'create', { name: 'Misc', kind: 'spend', icon: '⋯', sort_order: 8 }),
      await serverOp(10, 'cat-u1-misc', 'delete', {}),
      await serverOp(5, 'pets-uuid', 'create', { name: 'Pets', kind: 'spend', icon: null, sort_order: 14 }),
    ]
    const sync = fakeSync(server)

    await bootstrapCategories({ userId: U, sync })

    expect((await db.categories.get('cat-u1-food'))?.name).toBe('Dining')
    expect((await db.categories.get('cat-u1-misc'))?.deleted_at).toBeTruthy()
    // The custom category keeps its id (nothing shares its name) and nothing was seeded.
    expect((await db.categories.get('pets-uuid'))?.deleted_at ?? null).toBeNull()
    expect(await db.categories.count()).toBe(3)
    expect(await db.op_log.count()).toBe(server.length) // this device wrote no category ops
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('seeds the defaults for a new account, then syncs them', async () => {
    const sync = fakeSync([])

    await bootstrapCategories({ userId: U, sync })

    expect(await db.categories.count()).toBe(DEFAULT_CATEGORIES.length)
    expect((await db.categories.get('cat-u1-food'))?.name).toBe('Food')
    expect(sync).toHaveBeenCalledTimes(2)
  })

  it('seeds nothing and skips the cleanup while the first sync fails', async () => {
    const sync = vi.fn(async () => { throw new Error('offline') })

    await expect(bootstrapCategories({ userId: U, sync })).rejects.toThrow('offline')

    expect(await db.categories.count()).toBe(0)
    expect(await db.sync_meta.get('categories-deduped-v1')).toBeUndefined()
  })

  it('runs once when two starts overlap', async () => {
    const sync = fakeSync([])

    await Promise.all([bootstrapCategories({ userId: U, sync }), bootstrapCategories({ userId: U, sync })])

    expect(await db.categories.count()).toBe(DEFAULT_CATEGORIES.length)
    expect(await db.op_log.count()).toBe(DEFAULT_CATEGORIES.length)
  })
})

describe('keepBootstrapping', () => {
  beforeEach(async () => { await resetDb() })

  it('tries again after a failed first sync, and seeds a new account once it gets through', async () => {
    let fails = 2
    const sync = vi.fn(async () => { if (fails-- > 0) throw new Error('offline') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const stop = keepBootstrapping({ userId: U, sync, retryMs: [1, 1] })
    await vi.waitFor(async () => expect(await db.categories.count()).toBe(DEFAULT_CATEGORIES.length))
    stop()

    expect(sync).toHaveBeenCalledTimes(4) // 2 failures, the first sync, the push of the seed
  })

  it('stops trying once stopped', async () => {
    const sync = vi.fn(async () => { throw new Error('offline') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const stop = keepBootstrapping({ userId: U, sync, retryMs: [1] })
    await vi.waitFor(() => expect(sync).toHaveBeenCalled())
    stop()
    const calls = sync.mock.calls.length
    await new Promise(r => setTimeout(r, 20))

    expect(sync.mock.calls.length).toBe(calls)
    expect(await db.categories.count()).toBe(0)
  })
})
