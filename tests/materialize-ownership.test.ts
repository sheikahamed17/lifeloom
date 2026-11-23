import { describe, it, expect } from 'vitest'
import { migratedSqlite } from './helpers/migrated-sqlite'
import { kyselyOverSqlite } from './helpers/sqlite-kysely'
import { materializeRow } from '@/lib/materialize'
import type { Op } from '@/types/ops'

// The audit's IDOR (23 Nov 2026): user B sent its OWN create op that reused user
// A's entity id, and the projection upsert's conflict update overwrote A's row.
// The op log is per-user and was never affected; this guards the projection.
function setup() {
  const sqlite = migratedSqlite()
  const now = Date.now()
  sqlite.exec(`INSERT INTO user (id, email, name, email_verified, created_at, updated_at) VALUES
    ('user-a', 'a@test', 'A', 1, ${now}, ${now}), ('user-b', 'b@test', 'B', 1, ${now}, ${now})`)
  return { sqlite, db: kyselyOverSqlite(sqlite) }
}

const op = (o: Partial<Op> & Pick<Op, 'id' | 'user_id' | 'entity_kind' | 'entity_id' | 'payload'>): Op => ({
  hlc: '0000000000000001-000000-d', device_id: 'd', op_type: 'create', schema_version: 1, ...o,
})

describe('materializeRow never touches another user’s row', () => {
  it('a create reusing another user’s money id leaves that row as it was', async () => {
    const { sqlite, db } = setup()
    const base = { currency: 'INR', direction: 'in', occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }
    await materializeRow(db, op({ id: 'op-a', user_id: 'user-a', entity_kind: 'money', entity_id: 'm-1', payload: { ...base, amount: 5000000, description: 'A private salary' } }), 'user-a')
    await materializeRow(db, op({ id: 'op-b', user_id: 'user-b', hlc: '0000000000000002-000000-d', entity_kind: 'money', entity_id: 'm-1', payload: { ...base, amount: 1, description: 'overwritten by B' } }), 'user-b')
    const row = sqlite.prepare("SELECT user_id, amount, description FROM money_entries WHERE id = 'm-1'").get()
    expect(row).toEqual({ user_id: 'user-a', amount: 5000000, description: 'A private salary' })
  })

  it('the same for notes, and the owner’s own updates still apply', async () => {
    const { sqlite, db } = setup()
    const note = { occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }
    await materializeRow(db, op({ id: 'n-a', user_id: 'user-a', entity_kind: 'note', entity_id: 'n-1', payload: { ...note, body: 'secret' } }), 'user-a')
    await materializeRow(db, op({ id: 'n-b', user_id: 'user-b', hlc: '0000000000000002-000000-d', entity_kind: 'note', entity_id: 'n-1', payload: { ...note, body: 'B was here' } }), 'user-b')
    await materializeRow(db, op({ id: 'n-a2', user_id: 'user-a', hlc: '0000000000000003-000000-d', op_type: 'update', entity_kind: 'note', entity_id: 'n-1', payload: { body: 'edited by A' } }), 'user-a')
    expect(sqlite.prepare("SELECT user_id, body FROM note_entries WHERE id = 'n-1'").get()).toEqual({ user_id: 'user-a', body: 'edited by A' })
  })
})
