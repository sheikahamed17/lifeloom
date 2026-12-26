import { describe, it, expect, beforeEach, vi } from 'vitest'
import Dexie from 'dexie'
import { db, resetDb, moveSyncedListToOutbox } from '@/lib/dexie'
import { generateOp, applyLocalOp, getPendingOps, countPendingOps, pushPullOnce } from '@/lib/sync-client'

const serverOp = (n: number) => ({
  id: `srv-${n}`, hlc: `00000000009999${String(n).padStart(2, '0')}-000000-server`, device_id: 'server', user_id: 'u1',
  entity_kind: 'widget' as const, entity_id: `ws${n}`, op_type: 'create' as const, payload: { label: 's' }, schema_version: 1,
})

describe('outbox', () => {
  beforeEach(async () => { await resetDb() })

  it('holds only ops made here, oldest first; pulled ops never enter it', async () => {
    const a = await generateOp({ entity_kind: 'widget', entity_id: 'w1', op_type: 'create', payload: { label: 'a' }, user_id: 'u1' })
    const b = await generateOp({ entity_kind: 'widget', entity_id: 'w2', op_type: 'create', payload: { label: 'b' }, user_id: 'u1' })
    await applyLocalOp(b); await applyLocalOp(a)
    await applyLocalOp(serverOp(1), { fromServer: true })
    expect((await getPendingOps()).map(o => o.id)).toEqual([a.id, b.id])
    expect(await countPendingOps()).toBe(2)
    expect((await getPendingOps(1)).map(o => o.id)).toEqual([a.id])
  })

  it('empties as the server acknowledges, and stores no list of sent ids', async () => {
    const a = await generateOp({ entity_kind: 'widget', entity_id: 'w1', op_type: 'create', payload: { label: 'a' }, user_id: 'u1' })
    await applyLocalOp(a)
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const body = JSON.parse(String((init as RequestInit).body)) as { new_ops: Array<{ id: string }> }
      return new Response(JSON.stringify({ server_hlc: a.hlc, new_ops_from_server: [], applied_ack: body.new_ops.map(o => o.id) }))
    })
    await pushPullOnce({ userId: 'u1' })
    spy.mockRestore()
    expect(await countPendingOps()).toBe(0)
    expect(await db.sync_meta.get('synced_op_ids')).toBeUndefined()
  })

  it('drops an entry whose op is gone instead of sending nothing forever', async () => {
    await db.outbox.put({ id: 'ghost', hlc: '0000000000000001-000000-d1' })
    expect(await getPendingOps()).toEqual([])
    expect(await countPendingOps()).toBe(0)
  })
})

describe('Dexie v16 upgrade: synced_op_ids → outbox', () => {
  it('queues exactly the ops not on the old list, then drops the list', async () => {
    const name = `outbox-upgrade-${Math.random()}`
    const v15 = new Dexie(name)
    v15.version(1).stores({ op_log: 'id, hlc', sync_meta: 'key' })
    await v15.open()
    await v15.table('op_log').bulkPut([
      { id: 'sent-1', hlc: '0000000000000001-000000-d1' },
      { id: 'unsent', hlc: '0000000000000002-000000-d1' },
      { id: 'sent-2', hlc: '0000000000000003-000000-d1' },
    ])
    await v15.table('sync_meta').put({ key: 'synced_op_ids', value: 'sent-1,sent-2' })
    v15.close()

    const v16 = new Dexie(name)
    v16.version(1).stores({ op_log: 'id, hlc', sync_meta: 'key' })
    v16.version(2).stores({ outbox: 'id, hlc' }).upgrade(moveSyncedListToOutbox)
    await v16.open()
    expect((await v16.table('outbox').toArray()).map((r: { id: string }) => r.id)).toEqual(['unsent'])
    expect(await v16.table('sync_meta').get('synced_op_ids')).toBeUndefined()
    v16.close()
    await Dexie.delete(name)
  })
})
