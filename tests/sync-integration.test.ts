/* eslint-disable @typescript-eslint/no-explicit-any */
// The mock Kysely chain is generic + recursive; typing each call site
// precisely would be ~50 lines of fixture-only type definitions. Test
// fixture, not production code — `any` is the right escape valve here.
import { describe, it, expect, vi } from 'vitest'
import { applyOps } from '@/lib/op-log'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { Op } from '@/types/ops'

// Mock auth and Cloudflare context for integration tests
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: vi.fn(() => ({
    env: {
      DB: { /* mock D1 */ },
      BETTER_AUTH_SECRET: 'test-secret-32-chars-minimum!!!',
      BETTER_AUTH_URL: 'http://localhost:3000',
    },
  })),
}))

vi.mock('@/lib/auth', () => ({
  getSession: vi.fn(async (_req: Request) => {
    // Extract userId from request context (injected by test harness)
    const auth = (globalThis as any).__testAuth
    return auth ? { user: { id: auth.userId } } : null
  }),
}))

function mkOp(opts: Partial<Op> & { hlc: string; op_type: Op['op_type']; payload: Record<string, unknown> }): Op {
  return {
    id: opts.id ?? `op_${opts.hlc}`,
    hlc: opts.hlc,
    device_id: opts.device_id ?? 'd1',
    user_id: 'u1',
    entity_kind: 'widget',
    entity_id: 'w1',
    op_type: opts.op_type,
    payload: opts.payload,
    schema_version: 1,
  }
}

// ===== Test Harness for /api/sync integration tests =====
// In-memory mock database for testing server-side materialization.

interface DbTable {
  [key: string]: Record<string, unknown>[]
}

let mockDbInstance: DbTable = {}

function resetMockDb() {
  mockDbInstance = {
    op_log: [],
    widgets: [],
    categories: [],
    money_entries: [],
    recurring_rules: [],
    tasks: [],
    learning_entries: [],
    note_entries: [],
    journal_entries: [],
    people: [],
    expense_shares: [],
    insights: [],
  }
}

// Mock query builder for sync-integration tests
class MockQueryBuilder {
  private tableName: string
  private whereConditions: Array<[string, string, unknown]> = []
  private orders: Array<[string, 'asc' | 'desc']> = []
  private limitN: number | null = null

  constructor(tableName: string) {
    this.tableName = tableName
  }

  selectFrom(name: string) {
    this.tableName = name
    return this
  }

  where(col: string, op: string, val: unknown) {
    this.whereConditions.push([col, op, val])
    return this
  }

  select(_cols: string | string[]) {
    return this
  }

  selectAll() {
    return this
  }

  orderBy(col: string, dir: 'asc' | 'desc' = 'asc') {
    this.orders.push([col, dir])
    return this
  }

  limit(n: number) {
    this.limitN = n
    return this
  }

  async execute() {
    // Mimic Cloudflare D1's hard limit of 100 bound parameters per query.
    // Each '='/'>' condition binds 1 param; an 'in' condition binds one per
    // array element. A query that exceeds 100 is rejected by D1 at runtime —
    // reproduce that here so the dedup-chunking regression is covered.
    const boundParams = this.whereConditions.reduce(
      (n, [, op, val]) => n + (op === 'in' ? (val as unknown[]).length : 1),
      0,
    )
    if (boundParams > 100) {
      throw new Error(`D1_ERROR: too many SQL variables (${boundParams} bound parameters exceed the 100 limit)`)
    }

    const table = mockDbInstance[this.tableName] || []
    let filtered = [...table]

    for (const [col, op, val] of this.whereConditions) {
      filtered = filtered.filter(row => {
        if (op === '=') return row[col] === val
        // Numbers compare as numbers (applied_at); a missing value never matches.
        if (typeof val === 'number' && (op === '>' || op === '<')) {
          if (typeof row[col] !== 'number') return false
          return op === '>' ? (row[col] as number) > val : (row[col] as number) < val
        }
        if (op === '>') return String(row[col]) > String(val)
        if (op === '<') return String(row[col]) < String(val)
        if (op === 'in') return (val as unknown[]).includes(row[col])
        return true
      })
    }

    if (this.orders.length) {
      const cmp = (x: unknown, y: unknown) => typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0
      filtered.sort((a, b) => {
        for (const [c, dir] of this.orders) {
          const d = cmp(a[c], b[c])
          if (d !== 0) return dir === 'desc' ? -d : d
        }
        return 0
      })
    }

    if (this.limitN != null) filtered = filtered.slice(0, this.limitN)

    return filtered
  }

  async executeTakeFirst() {
    return (await this.execute())[0] || null
  }
}

class MockDb {
  selectFrom(name: string) {
    return new MockQueryBuilder(name)
  }

  insertInto(name: string) {
    return {
      values: (row: Record<string, unknown>) => {
        return {
          onConflict: (fn: (oc: any) => any) => {
            // Mock the conflict builder
            const oc = {
              column: (_col: string) => {
                return {
                  doNothing: () => ({
                    async execute() {
                      // Insert only if id doesn't exist (doNothing on conflict)
                      const table = mockDbInstance[name] || []
                      const idx = table.findIndex(r => r.id === row.id)
                      if (idx < 0) {
                        table.push(row)
                      }
                      mockDbInstance[name] = table
                    }
                  }),
                  doUpdateSet: (updates: Record<string, unknown>) => {
                    // Upsert: find by id and update (only when the existing row
                    // passes the optional DO UPDATE ... WHERE, like SQLite), else insert.
                    const upsert = (guard?: { col: string; val: unknown }) => ({
                      async execute() {
                        const table = mockDbInstance[name] || []
                        const idx = table.findIndex(r => r.id === row.id)
                        if (idx >= 0) {
                          if (!guard || table[idx][guard.col] === guard.val) table[idx] = { ...table[idx], ...updates }
                        } else {
                          table.push(row)
                        }
                        mockDbInstance[name] = table
                      }
                    })
                    return {
                      ...upsert(),
                      where: (col: string, _op: string, val: unknown) => upsert({ col, val }),
                    }
                  }
                }
              }
            }
            // Call the function with mock oc
            const result = fn(oc)
            return result
          },
          async execute() {
            // Simple insert without conflict handling
            const table = mockDbInstance[name] || []
            const idx = table.findIndex(r => r.id === row.id)
            if (idx >= 0) {
              table[idx] = { ...table[idx], ...row }
            } else {
              table.push(row)
            }
            mockDbInstance[name] = table
          }
        }
      }
    }
  }
}

function createMockKysely() {
  return new MockDb()
}

// Mock createDb to return our mock
vi.mock('@/lib/db', () => ({
  createDb: vi.fn(() => createMockKysely()),
}))

async function withTestUser(
  fn: (opts: {
    userId: string
    callSync: (payload: any) => Promise<any>
    testDb: MockDb
  }) => Promise<void>,
) {
  resetMockDb()
  const userId = 'test-user-' + Math.random().toString(36).slice(2, 8)

  // Set auth context for this user
  ;(globalThis as any).__testAuth = { userId }

  // Import route (it's mocked to use our mock db)
  const { POST } = await import('../src/app/api/sync/route')

  const callSync = async (payload: any) => {
    const req = new Request('http://localhost/api/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    })

    const response = await POST(req)
    const data = await response.json()
    return data
  }

  const testDb = createMockKysely()

  try {
    await fn({
      userId,
      callSync,
      testDb,
    })
  } finally {
    ;(globalThis as any).__testAuth = null
  }
}

describe('two-device convergence', () => {
  it('two devices writing different fields concurrently converge to the same state', () => {
    const d1Op = mkOp({ hlc: '0000000000000010-000000-d1', device_id: 'd1', op_type: 'create', payload: { label: 'init' } })
    // d2 sees d1's create after it has already issued an update on a different field
    const d2Op = mkOp({ hlc: '0000000000000020-000000-d2', device_id: 'd2', op_type: 'update', payload: { color: 'red' } })
    const d1Op2 = mkOp({ hlc: '0000000000000030-000000-d1', device_id: 'd1', op_type: 'update', payload: { size: 'L' } })

    // Device 1 applies in d1, d2, d3 order
    const final1 = applyOps(undefined, [d1Op, d2Op, d1Op2])
    // Device 2 receives in d2, d1, d3 order (different network ordering)
    const final2 = applyOps(undefined, [d2Op, d1Op, d1Op2])

    // With byte-perfect determinism from T13, no need to strip created_at/updated_at
    expect(final1).toEqual(final2)
    expect(final1?.label).toBe('init')
    expect(final1?.color).toBe('red')
    expect(final1?.size).toBe('L')
  })

  it('same field written by two devices: higher HLC wins regardless of arrival order', () => {
    const d1 = mkOp({ hlc: '0000000000000010-000000-d1', device_id: 'd1', op_type: 'create', payload: { label: 'd1-label' } })
    const d2 = mkOp({ hlc: '0000000000000020-000000-d2', device_id: 'd2', op_type: 'update', payload: { label: 'd2-label' } })

    const order1 = applyOps(undefined, [d1, d2])
    const order2 = applyOps(undefined, [d2, d1])

    expect(order1?.label).toBe('d2-label')
    expect(order2?.label).toBe('d2-label')
  })
})

describe('/api/sync — Phase 1 entity kinds', () => {
  it('persists a money entry and includes it in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-m1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'money',
        entity_id: 'm1',
        op_type: 'create' as const,
        payload: {
          amount: 8000,
          currency: 'INR',
          direction: 'out' as const,
          occurred_at: '2026-06-18T14:30:00Z',
          source: 'manual' as const,
          description: 'chai',
        },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-m1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      expect(pull.new_ops_from_server[0].entity_kind).toBe('money')

      const rows = await testDb.selectFrom('money_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].amount).toBe(8000)
    })
  })

  it('round-trips split_group_id on a money entry (split part)', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-split-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'money',
        entity_id: 'ms1',
        op_type: 'create' as const,
        payload: {
          amount: 1500, currency: 'INR', direction: 'out' as const,
          occurred_at: '2026-09-01T10:00:00Z', source: 'manual' as const,
          category_id: 'cat-groceries', split_group_id: 'grp-1',
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op] })

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server[0].payload.split_group_id).toBe('grp-1')

      const rows = await testDb.selectFrom('money_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows[0].split_group_id).toBe('grp-1')
    })
  })

  it('round-trips settles_person_id on a money entry, and untagging leaves the other fields alone', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const create = {
        id: 'op-rep-1', hlc: '0000000000000001-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'money', entity_id: 'mr1', op_type: 'create' as const,
        payload: {
          amount: 300000, currency: 'INR', direction: 'in' as const, occurred_at: '2026-11-18T10:00:00Z',
          source: 'email' as const, description: 'ARUN KUMAR S', tags: ['upi'], settles_person_id: 'p-arun',
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [create] })
      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server[0].payload.settles_person_id).toBe('p-arun')
      let rows = await testDb.selectFrom('money_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows[0].settles_person_id).toBe('p-arun')

      const untag = { ...create, id: 'op-rep-2', hlc: '0000000000000002-000000-d1', op_type: 'update' as const, payload: { settles_person_id: null } }
      await callSync({ device_id: 'd1', new_ops: [untag] })
      rows = await testDb.selectFrom('money_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows[0].settles_person_id).toBeNull()
      expect(rows[0].amount).toBe(300000)
      expect(rows[0].description).toBe('ARUN KUMAR S')
      expect(JSON.parse(rows[0].tags as string)).toEqual(['upi'])
    })
  })

  it('round-trips match_names on a person without touching name or is_archived', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const base = { device_id: 'd1', user_id: userId, entity_kind: 'person', entity_id: 'p-arun', schema_version: 1 }
      await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'op-p-1', hlc: '0000000000000001-000000-d1', op_type: 'create' as const, payload: { name: 'Arun', is_archived: 0 } }] })
      await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'op-p-2', hlc: '0000000000000002-000000-d1', op_type: 'update' as const, payload: { match_names: '["ARUN KUMAR S"]' } }] })
      const rows = await testDb.selectFrom('people').where('user_id', '=', userId).selectAll().execute()
      expect(rows[0].match_names).toBe('["ARUN KUMAR S"]')
      expect(rows[0].name).toBe('Arun')
      expect(rows[0].is_archived).toBe(0)
    })
  })

  it('round-trips match_merchants on a category without touching its name or kind', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const base = { device_id: 'd1', user_id: userId, entity_kind: 'category', entity_id: 'c-groc', schema_version: 1 }
      await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'op-c-1', hlc: '0000000000000001-000000-d1', op_type: 'create' as const, payload: { name: 'Groceries', kind: 'spend', sort_order: 0 } }] })
      await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'op-c-2', hlc: '0000000000000002-000000-d1', op_type: 'update' as const, payload: { match_merchants: '["INDBAZAAR"]' } }] })
      const rows = await testDb.selectFrom('categories').where('user_id', '=', userId).selectAll().execute()
      expect(rows[0].match_merchants).toBe('["INDBAZAAR"]')
      expect(rows[0].name).toBe('Groceries')
      expect(rows[0].kind).toBe('spend')
      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server.map((o: { payload: Record<string, unknown> }) => o.payload.match_merchants).filter(Boolean)).toEqual(['["INDBAZAAR"]'])
    })
  })

  it('rejects an op with impossible values: not stored, but acknowledged so the client stops re-sending it', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const bad = {
        id: 'op-bad', hlc: '0000000000000001-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'money', entity_id: 'mbad', op_type: 'create' as const,
        payload: { amount: 'abc', currency: 'XYZ', direction: 'sideways', occurred_at: 'not-a-date', source: 'manual' },
        schema_version: 1,
      }
      const good = { ...bad, id: 'op-good', hlc: '0000000000000002-000000-d1', entity_id: 'mgood',
        payload: { amount: 100, currency: 'INR', direction: 'out', occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual' } }
      const res = await callSync({ device_id: 'd1', new_ops: [bad, good] })
      expect(res.applied_ack).toEqual(['op-bad', 'op-good'])
      expect(res.rejected).toEqual([{ id: 'op-bad', reason: expect.stringMatching(/amount/) }])
      const stored = await testDb.selectFrom('op_log').where('user_id', '=', userId).selectAll().execute()
      expect(stored.map((r: Record<string, unknown>) => r.id)).toEqual(['op-good'])
    })
  })

  it('handles at most 50 ops per request and acknowledges only those (the rest come next time)', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const ops = Array.from({ length: 70 }, (_, i) => ({
        id: `op-n${i}`, hlc: `${String(i + 1).padStart(16, '0')}-000000-d1`, device_id: 'd1', user_id: userId,
        entity_kind: 'note', entity_id: `n${i}`, op_type: 'create' as const,
        payload: { body: 'x', occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }, schema_version: 1,
      }))
      const first = await callSync({ device_id: 'd1', new_ops: ops })
      expect(first.applied_ack).toHaveLength(50)
      expect(first.applied_ack[49]).toBe('op-n49')
      const second = await callSync({ device_id: 'd1', new_ops: ops.slice(50) })
      expect(second.applied_ack).toHaveLength(20)
    })
  })

  it('a stale device\'s automatic edit (keep_deleted) does not bring back an entry another device deleted', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const base = { user_id: userId, entity_kind: 'money', entity_id: 'm-gone', schema_version: 1 }
      await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'c', hlc: '0000000000000001-000000-d1', device_id: 'd1', op_type: 'create' as const,
        payload: { amount: 500, currency: 'INR', direction: 'out' as const, occurred_at: '2026-06-18T14:30:00Z', source: 'manual' as const, description: 'chai' } }] })
      // d2 deletes it; d1 hasn't pulled that yet and runs a category merge over it.
      await callSync({ device_id: 'd2', new_ops: [{ ...base, id: 'd', hlc: '0000000000000002-000000-d2', device_id: 'd2', op_type: 'delete' as const, payload: {} }] })
      const push = await callSync({ device_id: 'd1', new_ops: [{ ...base, id: 'u', hlc: '0000000000000003-000000-d1', device_id: 'd1', op_type: 'update' as const,
        payload: { category_id: 'cat-food', keep_deleted: true } }] })
      expect(push.applied_ack).toEqual(['u'])
      const [row] = await testDb.selectFrom('money_entries').where('user_id', '=', userId).selectAll().execute()
      expect(row.deleted_at).not.toBeNull()
      expect(row).not.toHaveProperty('keep_deleted')
      // A device replaying the log agrees.
      const pull = await callSync({ device_id: 'd3', new_ops: [] })
      expect(applyOps(undefined, pull.new_ops_from_server)?.deleted_at).not.toBeNull()
    })
  })

  it('persists a category entry', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-c1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'category',
        entity_id: 'c1',
        op_type: 'create' as const,
        payload: { name: 'Food', kind: 'spend' as const, sort_order: 0, icon: '🍴' },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op] })
      const rows = await testDb.selectFrom('categories').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].name).toBe('Food')
    })
  })

  it('materializes a category create that omits is_archived without writing an explicit NULL', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      // Category create ops omit the optional is_archived (op schema: .optional()).
      const op = {
        id: 'op-c2',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'category',
        entity_id: 'c2',
        op_type: 'create' as const,
        payload: { name: 'Groceries', kind: 'spend' as const, sort_order: 1 },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op] })
      const rows = await testDb.selectFrom('categories').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      // Regression (prod SQLITE_CONSTRAINT: NOT NULL categories.is_archived):
      // the old `merged[f] ?? null` wrote an explicit NULL for the omitted
      // is_archived, bypassing the column DEFAULT 0. The materialized row must
      // NOT carry an explicit null — the field is omitted so the DB default applies.
      expect(rows[0].is_archived).not.toBeNull()
    })
  })

  it('persists a widget entry with type and sort_order', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-w1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'widget' as const,
        entity_id: 'widget-spent',
        op_type: 'create' as const,
        payload: { type: 'spent', sort_order: 2, label: null },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-w1'])

      // Verify server-side materialization
      const rows = await testDb.selectFrom('widgets').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].type).toBe('spent')
      expect(rows[0].sort_order).toBe(2)
      expect(rows[0].label).toBeNull()

      // Verify client-side round-trip: op is included in next pull (generic applyOp propagates type/sort_order)
      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      const pulledOp = pull.new_ops_from_server[0]
      expect(pulledOp.entity_kind).toBe('widget')
      expect(pulledOp.payload.type).toBe('spent')
      expect(pulledOp.payload.sort_order).toBe(2)
    })
  })

  it('persists a recurring rule', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-r1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'recurring',
        entity_id: 'r1',
        op_type: 'create' as const,
        payload: {
          amount: 2500000,
          currency: 'INR',
          direction: 'out' as const,
          period: 'monthly' as const,
          interval_count: 1,
          anchor_at: '2026-06-01T00:00:00Z',
          next_due_at: '2026-07-01T00:00:00Z',
          end_condition_kind: 'never' as const,
          is_active: 1,
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op] })
      const rows = await testDb.selectFrom('recurring_rules').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].period).toBe('monthly')
      expect(rows[0].next_due_at).toBe('2026-07-01T00:00:00Z')
    })
  })
})

describe('/api/sync — Phase 2 task entity_kind', () => {
  it('persists a task entry and includes it in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-task-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1', user_id: userId,
        entity_kind: 'task',
        entity_id: 'task-1',
        op_type: 'create',
        payload: {
          title: 'call mom',
          due_at: '2026-06-19T15:00:00.000Z',
          priority: 'medium',
          source: 'voice',
          raw_input: 'remind me to call mom tomorrow at 3',
        },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-task-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      expect(pull.new_ops_from_server[0].entity_kind).toBe('task')

      // Server-side row materialized
      const rows = await testDb.selectFrom('tasks').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].title).toBe('call mom')
      expect(rows[0].priority).toBe('medium')
    })
  })
})

describe('/api/sync — Phase 3 insight materialization', () => {
  it('materializes a create insight op to D1 insights table', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-insight-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'insight',
        entity_id: 'insight-1',
        op_type: 'create' as const,
        payload: {
          period: 'weekly',
          starts_at: '2026-06-21T18:30:00.000Z',
          ends_at: '2026-06-28T18:30:00.000Z',
          summary: 'Great week!',
          metrics: JSON.stringify({ spend_total: 5000 }),
        },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-insight-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      expect(pull.new_ops_from_server[0].entity_kind).toBe('insight')

      // Server-side row materialized
      const rows = await testDb.selectFrom('insights').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].summary).toBe('Great week!')
      expect(rows[0].period).toBe('weekly')
    })
  })
})

describe('/api/sync — Learning domain', () => {
  it('persists a learning entry and includes it in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-learning-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'learning',
        entity_id: 'learning-1',
        op_type: 'create' as const,
        payload: {
          text: 'The borrow checker prevents data races',
          tags: ['Rust', 'concurrency'],
          attribution: 'Rust book',
          occurred_at: '2026-07-08T10:00:00.000Z',
          source: 'voice',
        },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-learning-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      expect(pull.new_ops_from_server[0].entity_kind).toBe('learning')

      // Server-side row materialized
      const rows = await testDb.selectFrom('learning_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].text).toBe('The borrow checker prevents data races')
      expect(rows[0].attribution).toBe('Rust book')
      expect(rows[0].source).toBe('voice')

      // tags JSON round-trips correctly
      const tags = JSON.parse(rows[0].tags as string)
      expect(tags).toEqual(['Rust', 'concurrency'])
    })
  })

  it('whole-array tags LWW: second op with newer HLC replaces entire tags array', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      // Initial create
      const op1 = {
        id: 'op-learning-2a',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'learning',
        entity_id: 'learning-2',
        op_type: 'create' as const,
        payload: {
          text: 'Learning about TypeScript',
          tags: ['TypeScript', 'JavaScript'],
          attribution: null,
          occurred_at: '2026-07-08T11:00:00.000Z',
          source: 'manual',
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op1] })

      // Second op with newer HLC updates only tags
      const op2 = {
        id: 'op-learning-2b',
        hlc: '0000000000000002-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'learning',
        entity_id: 'learning-2',
        op_type: 'update' as const,
        payload: {
          tags: ['TypeScript', 'Web Development', 'Frontend'],
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op2] })

      // Verify whole-array LWW: tags are completely replaced
      const rows = await testDb.selectFrom('learning_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      const tags = JSON.parse(rows[0].tags as string)
      expect(tags).toEqual(['TypeScript', 'Web Development', 'Frontend'])
      // Verify other fields are unchanged
      expect(rows[0].text).toBe('Learning about TypeScript')
    })
  })
})

describe('/api/sync — Journal domain', () => {
  it('persists a journal entry (body + mood) and includes it in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-journal-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'journal',
        entity_id: 'j1',
        op_type: 'create' as const,
        payload: { body: 'Shipped the journal domain today', mood: '🙂', occurred_at: '2026-09-01T10:00:00Z', source: 'manual' },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-journal-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server[0].entity_kind).toBe('journal')

      const rows = await testDb.selectFrom('journal_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].body).toBe('Shipped the journal domain today')
      expect(rows[0].mood).toBe('🙂')
    })
  })

  it('per-field LWW: a mood-only update leaves the body intact', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      await callSync({ device_id: 'd1', new_ops: [{
        id: 'op-j2a', hlc: '0000000000000001-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'journal', entity_id: 'j2', op_type: 'create',
        payload: { body: 'Original body', mood: '😐', occurred_at: '2026-09-01T10:00:00Z', source: 'manual' },
        schema_version: 1,
      }] })
      await callSync({ device_id: 'd1', new_ops: [{
        id: 'op-j2b', hlc: '0000000000000002-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'journal', entity_id: 'j2', op_type: 'update',
        payload: { mood: '😀' },
        schema_version: 1,
      }] })
      const rows = await testDb.selectFrom('journal_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].mood).toBe('😀')
      expect(rows[0].body).toBe('Original body')
    })
  })
})

describe('/api/sync — Shared expenses (person + expense_share)', () => {
  it('persists a person and an expense_share and includes both in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const push = await callSync({ device_id: 'd1', new_ops: [
        {
          id: 'op-person-1', hlc: '0000000000000001-000000-d1', device_id: 'd1', user_id: userId,
          entity_kind: 'person', entity_id: 'p1', op_type: 'create' as const,
          payload: { name: 'Arun', is_archived: 0 }, schema_version: 1,
        },
        {
          id: 'op-share-1', hlc: '0000000000000002-000000-d1', device_id: 'd1', user_id: userId,
          entity_kind: 'expense_share', entity_id: 's1', op_type: 'create' as const,
          payload: { money_entry_id: 'm-rent', person_id: 'p1', amount: 1000000, settled_at: null, settled_account_id: null, note: 'Nov rent' },
          schema_version: 1,
        },
      ] })
      expect(push.applied_ack).toEqual(['op-person-1', 'op-share-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server.map((o: { entity_kind: string }) => o.entity_kind)).toEqual(['person', 'expense_share'])

      const people = await testDb.selectFrom('people').where('user_id', '=', userId).selectAll().execute()
      expect(people).toHaveLength(1)
      expect(people[0].name).toBe('Arun')
      const shares = await testDb.selectFrom('expense_shares').where('user_id', '=', userId).selectAll().execute()
      expect(shares).toHaveLength(1)
      expect(shares[0].money_entry_id).toBe('m-rent')
      expect(shares[0].amount).toBe(1000000)
      expect(shares[0].settled_at).toBeNull()
    })
  })

  it('per-field LWW: settling a share leaves amount and person intact', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      await callSync({ device_id: 'd1', new_ops: [{
        id: 'op-s2a', hlc: '0000000000000001-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'expense_share', entity_id: 's2', op_type: 'create',
        payload: { money_entry_id: 'm1', person_id: 'p1', amount: 2400 }, schema_version: 1,
      }] })
      await callSync({ device_id: 'd1', new_ops: [{
        id: 'op-s2b', hlc: '0000000000000002-000000-d1', device_id: 'd1', user_id: userId,
        entity_kind: 'expense_share', entity_id: 's2', op_type: 'update',
        payload: { settled_at: '2026-11-05T10:00:00Z', settled_account_id: 'acc-bank' }, schema_version: 1,
      }] })
      const rows = await testDb.selectFrom('expense_shares').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].settled_at).toBe('2026-11-05T10:00:00Z')
      expect(rows[0].settled_account_id).toBe('acc-bank')
      expect(rows[0].amount).toBe(2400)
      expect(rows[0].person_id).toBe('p1')
    })
  })
})

describe('/api/sync — Notes domain', () => {
  it('persists a note entry and includes it in the next pull', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const op = {
        id: 'op-note-1',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'note',
        entity_id: 'note-1',
        op_type: 'create' as const,
        payload: {
          title: 'Quick note',
          body: 'The wifi password is hunter2',
          tags: ['network', 'home'],
          occurred_at: '2026-07-08T10:00:00.000Z',
          source: 'voice',
        },
        schema_version: 1,
      }
      const push = await callSync({ device_id: 'd1', new_ops: [op] })
      expect(push.applied_ack).toEqual(['op-note-1'])

      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toHaveLength(1)
      expect(pull.new_ops_from_server[0].entity_kind).toBe('note')

      // Server-side row materialized
      const rows = await testDb.selectFrom('note_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      expect(rows[0].title).toBe('Quick note')
      expect(rows[0].body).toBe('The wifi password is hunter2')
      expect(rows[0].source).toBe('voice')

      // tags JSON round-trips correctly
      const tags = JSON.parse(rows[0].tags as string)
      expect(tags).toEqual(['network', 'home'])
    })
  })

  it('whole-array tags LWW: second op with newer HLC replaces entire tags array', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      // Initial create
      const op1 = {
        id: 'op-note-2a',
        hlc: '0000000000000001-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'note',
        entity_id: 'note-2',
        op_type: 'create' as const,
        payload: {
          title: 'Note about meetings',
          body: 'Had a great standup meeting today',
          tags: ['work', 'meeting'],
          occurred_at: '2026-07-08T11:00:00.000Z',
          source: 'manual',
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op1] })

      // Second op with newer HLC updates only tags
      const op2 = {
        id: 'op-note-2b',
        hlc: '0000000000000002-000000-d1',
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'note',
        entity_id: 'note-2',
        op_type: 'update' as const,
        payload: {
          tags: ['work', 'standup', 'productive'],
        },
        schema_version: 1,
      }
      await callSync({ device_id: 'd1', new_ops: [op2] })

      // Verify whole-array LWW: tags are completely replaced
      const rows = await testDb.selectFrom('note_entries').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(1)
      const tags = JSON.parse(rows[0].tags as string)
      expect(tags).toEqual(['work', 'standup', 'productive'])
      // Verify other fields are unchanged
      expect(rows[0].body).toBe('Had a great standup meeting today')
      expect(rows[0].title).toBe('Note about meetings')
    })
  })
})

describe('/api/sync — D1 bound-parameter limit (dedup chunking)', () => {
  it('does not 500 when a client pushes more than 100 new ops in one sync', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      // A wedged client accumulates unsynced ops; once it re-pushes >100 at
      // once, the dedup query `id IN (...)` binds >100 params. D1 rejects that
      // (mock throws above), which — before chunking — surfaced as a 500 that
      // never marks anything synced, permanently wedging sync.
      const ops = Array.from({ length: 150 }, (_, i) => ({
        id: `op-bulk-${i}`,
        hlc: `${String(i + 1).padStart(16, '0')}-000000-d1`,
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'money' as const,
        entity_id: `m-${i}`,
        op_type: 'create' as const,
        payload: { amount: 100, currency: 'INR', direction: 'out' as const, occurred_at: '2026-08-01T00:00:00Z', source: 'manual' as const },
        schema_version: 1,
      }))

      // An older client sends its whole backlog every time; the server takes 50
      // per request and acks only those, so the client converges in turns.
      let pending = ops
      for (let round = 0; round < 10 && pending.length > 0; round++) {
        const push = await callSync({ device_id: 'd1', new_ops: pending })
        expect(push.error).toBeUndefined()
        expect(push.applied_ack.length).toBeLessThanOrEqual(50)
        const acked = new Set(push.applied_ack)
        pending = pending.filter(o => !acked.has(o.id))
      }
      expect(pending).toEqual([])

      // All 150 persisted to the op_log exactly once.
      const rows = await testDb.selectFrom('op_log').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(150)
    })
  })

  it('still dedups correctly across chunk boundaries when re-pushing a large batch', async () => {
    await withTestUser(async ({ userId, callSync, testDb }) => {
      const mk = (i: number) => ({
        id: `op-dd-${i}`,
        hlc: `${String(i + 1).padStart(16, '0')}-000000-d1`,
        device_id: 'd1',
        user_id: userId,
        entity_kind: 'money' as const,
        entity_id: `m-${i}`,
        op_type: 'create' as const,
        payload: { amount: 100, currency: 'INR', direction: 'out' as const, occurred_at: '2026-08-01T00:00:00Z', source: 'manual' as const },
        schema_version: 1,
      })
      const ops = Array.from({ length: 130 }, (_, i) => mk(i))
      const pushAll = async () => {
        let pending = ops
        for (let round = 0; round < 10 && pending.length > 0; round++) {
          const res = await callSync({ device_id: 'd1', new_ops: pending })
          expect(res.error).toBeUndefined()
          const acked = new Set(res.applied_ack)
          pending = pending.filter(o => !acked.has(o.id))
        }
      }
      await pushAll()
      // Re-push the exact same 130 ops: dedup must recognise all as existing,
      // creating no duplicates.
      await pushAll()
      const rows = await testDb.selectFrom('op_log').where('user_id', '=', userId).selectAll().execute()
      expect(rows).toHaveLength(130)
    })
  })
})

describe('/api/sync — incremental (bounded)', () => {
  it('only returns ops newer than the client cursor, and dedups a re-pushed op', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const mk = (id: string, hlc: string) => ({
        id, hlc, device_id: 'd1', user_id: userId, entity_kind: 'money', entity_id: id,
        op_type: 'create' as const,
        payload: { amount: 100, currency: 'INR', direction: 'out' as const, occurred_at: '2026-08-01T00:00:00Z', source: 'manual' as const },
        schema_version: 1,
      })
      await callSync({ device_id: 'd1', new_ops: [mk('op-1', '0000000000000001-000000-d1')] })
      const push2 = await callSync({ device_id: 'd1', new_ops: [mk('op-2', '0000000000000002-000000-d1')] })
      expect(push2.applied_ack).toEqual(['op-2'])

      // Cursor after op-1 → pull returns only op-2 (not the whole log)
      const pull = await callSync({ device_id: 'd2', last_synced_hlc: '0000000000000001-000000-d1', new_ops: [] })
      expect(pull.new_ops_from_server.map((o: {id: string}) => o.id)).toEqual(['op-2'])

      // Re-pushing op-1 (already known) creates no duplicate; op_log stays 2
      await callSync({ device_id: 'd1', new_ops: [mk('op-1', '0000000000000001-000000-d1')] })
      const all = await callSync({ device_id: 'd3', new_ops: [] })
      expect(all.new_ops_from_server).toHaveLength(2)
      expect(pull.server_hlc).toBe('0000000000000002-000000-d1')
    })
  })
})

describe('/api/sync — ops that used to break sync for every device', () => {
  const note = (userId: string, id: string, hlc: string, payload: Record<string, unknown> = { body: 'x', occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }) => ({
    id, hlc, device_id: 'd1', user_id: userId, entity_kind: 'note', entity_id: id, op_type: 'create' as const, payload, schema_version: 1,
  })
  const at = (ms: number, dev = 'd1') => `${String(ms).padStart(16, '0')}-000000-${dev}`

  it('holds back an op stamped more than a day ahead (not stored, not acknowledged), and the cursor never passes the clock', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const now = Date.now()
      const res = await callSync({ device_id: 'd1', new_ops: [
        note(userId, 'op-far', '9999999999999999-000000-evil'),
        note(userId, 'op-2d', at(now + 2 * 86_400_000)),
        note(userId, 'op-ok', at(now - 1000)),
      ] })
      expect(res.applied_ack).toEqual(['op-ok'])
      expect(res.deferred).toEqual(['op-far', 'op-2d'])
      expect(res.server_hlc < at(now)).toBe(true)
      // A later honest op stamped before the previous one is still pulled.
      await callSync({ device_id: 'd2', new_ops: [note(userId, 'op-late', at(now - 60_000, 'd2'))] })
      const pull = await callSync({ device_id: 'd3', last_synced_hlc: res.server_hlc, new_ops: [] })
      expect(pull.new_ops_from_server.map((o: { id: string }) => o.id)).toContain('op-late')
    })
  })

  it('refuses reserved payload keys (acknowledged so the client stops re-sending)', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const res = await callSync({ device_id: 'd1', new_ops: [note(userId, 'op-bad', at(Date.now() - 1000), { body: 'x', field_hlcs: null })] })
      expect(res.applied_ack).toEqual(['op-bad'])
      expect(res.rejected).toEqual([{ id: 'op-bad', reason: expect.stringMatching(/field_hlcs/) }])
      expect((await callSync({ device_id: 'd2', new_ops: [] })).new_ops_from_server).toEqual([])
    })
  })

  it('never sends an op past the clock window, even one stored before the window existed', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      mockDbInstance.op_log.push({ id: 'op-old-evil', user_id: userId, hlc: '9999999999999999-000000-evil', device_id: 'x', entity_kind: 'note', entity_id: 'n', op_type: 'create', payload: '{}', schema_version: 1 })
      const pull = await callSync({ device_id: 'd2', new_ops: [] })
      expect(pull.new_ops_from_server).toEqual([])
    })
  })

  it('ignores a stored cursor from before the window (that device pulls everything once)', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      await callSync({ device_id: 'd1', new_ops: [note(userId, 'op-1', at(Date.now() - 1000))] })
      const pull = await callSync({ device_id: 'd2', last_synced_hlc: '9999999999999999-000000-evil', new_ops: [] })
      expect(pull.new_ops_from_server.map((o: { id: string }) => o.id)).toEqual(['op-1'])
    })
  })

  it('answers a cursor that is not an HLC with a 400, not a 500', async () => {
    await withTestUser(async () => {
      const { POST } = await import('../src/app/api/sync/route')
      const res = await POST(new Request('http://localhost/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_id: 'd', last_synced_hlc: 'garbage', new_ops: [] }) }))
      expect(res.status).toBe(400)
    })
  })

  it('refuses a body that is not JSON by type (a cross-site form or text/plain post)', async () => {
    await withTestUser(async () => {
      const { POST } = await import('../src/app/api/sync/route')
      const res = await POST(new Request('http://localhost/api/sync', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ device_id: 'd', new_ops: [] }) }))
      expect(res.status).toBe(415)
    })
  })

  it('in the public demo, stores nothing a visitor sends but still serves the seed', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      mockDbInstance.op_log.push({ id: 'op-seed', user_id: userId, hlc: at(Date.now() - 1000, 'seed'), device_id: 'seed', entity_kind: 'note', entity_id: 'n-seed', op_type: 'create', payload: '{"body":"seed"}', schema_version: 1 })
      const demoEnv = { env: { DB: {}, DEMO_MODE: 'true' } }
      vi.mocked(getCloudflareContext).mockReturnValueOnce(demoEnv as never).mockReturnValueOnce(demoEnv as never)
      const res = await callSync({ device_id: 'd1', new_ops: [note(userId, 'op-phish', at(Date.now() - 500))] })
      expect(res.applied_ack).toEqual(['op-phish'])
      expect(res.new_ops_from_server.map((o: { id: string }) => o.id)).toEqual(['op-seed'])
      const other = await callSync({ device_id: 'd2', new_ops: [] })
      expect(other.new_ops_from_server.map((o: { id: string }) => o.id)).toEqual(['op-seed'])
    })
  })
})

describe('/api/sync — pull by arrival (pull_cursor)', () => {
  const note = (userId: string, id: string, hlc: string, device = 'd1') => ({
    id, hlc, device_id: device, user_id: userId, entity_kind: 'note', entity_id: id, op_type: 'create' as const,
    payload: { body: id, occurred_at: '2026-11-20T10:00:00.000Z', source: 'manual', tags: [] }, schema_version: 1,
  })
  const at = (ms: number, dev = 'd1') => `${String(ms).padStart(16, '0')}-000000-${dev}`
  const START = '0000000000000000~'
  const ids = (res: { new_ops_from_server: Array<{ id: string }> }) => res.new_ops_from_server.map(o => o.id)

  it('sends another device an edit made offline long before its cursor (the HLC cursor never did)', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const now = Date.now()
      // A syncs its own recent edit; its cursors move past "50 minutes ago".
      await callSync({ device_id: 'A', pull_cursor: START, new_ops: [note(userId, 'a-1', at(now - 30 * 60_000, 'A'), 'A')] })
      // Age that arrival past the settle window, as if A synced a while ago.
      mockDbInstance.op_log[0].applied_at = now - 10 * 60_000
      const a1 = await callSync({ device_id: 'A', pull_cursor: START, last_synced_hlc: undefined, new_ops: [] })
      expect(ids(a1)).toEqual(['a-1'])
      const hlcCursor = (await callSync({ device_id: 'A', new_ops: [] })).server_hlc
      // B was offline and comes back with a note written 50 minutes ago.
      await callSync({ device_id: 'B', pull_cursor: START, new_ops: [note(userId, 'b-offline', at(now - 50 * 60_000, 'B'), 'B')] })
      // By arrival, A is sent it.
      const a2 = await callSync({ device_id: 'A', pull_cursor: a1.pull_cursor, new_ops: [] })
      expect(ids(a2)).toContain('b-offline')
      // The HLC cursor (an older app) is past it.
      const legacy = await callSync({ device_id: 'A', last_synced_hlc: hlcCursor, new_ops: [] })
      expect(ids(legacy)).not.toContain('b-offline')
    })
  })

  it('pages a long history, PULL_PAGE at a time, with nothing missed or repeated', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const old = Date.now() - 3_600_000
      for (let i = 0; i < 1200; i++) {
        mockDbInstance.op_log.push({ id: `op-${String(i).padStart(4, '0')}`, user_id: userId, hlc: at(old + i), device_id: 'd1', entity_kind: 'note', entity_id: `n${i}`, op_type: 'create', payload: '{"body":"x"}', schema_version: 1, applied_at: old + Math.floor(i / 7) })
      }
      const seen: string[] = []
      let cursor = START
      const pages: number[] = []
      for (let round = 0; round < 10; round++) {
        const res = await callSync({ device_id: 'd2', pull_cursor: cursor, new_ops: [] })
        pages.push(res.new_ops_from_server.length)
        seen.push(...ids(res))
        cursor = res.pull_cursor
        if (!res.more_to_pull) break
      }
      expect(pages).toEqual([500, 500, 200])
      expect(new Set(seen).size).toBe(1200)
      expect(seen).toHaveLength(1200)
    })
  })

  it('pages through more ops stored in one millisecond than fit in a page (the demo seed)', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const t = Date.now() - 3_600_000
      for (let i = 0; i < 700; i++) {
        mockDbInstance.op_log.push({ id: `s-${String(i).padStart(4, '0')}`, user_id: userId, hlc: at(t + i), device_id: 'seed', entity_kind: 'note', entity_id: `s${i}`, op_type: 'create', payload: '{"body":"x"}', schema_version: 1, applied_at: t })
      }
      const first = await callSync({ device_id: 'd2', pull_cursor: START, new_ops: [] })
      expect(first.more_to_pull).toBe(true)
      const second = await callSync({ device_id: 'd2', pull_cursor: first.pull_cursor, new_ops: [] })
      expect(first.new_ops_from_server.length + second.new_ops_from_server.length).toBe(700)
      expect(new Set([...ids(first), ...ids(second)]).size).toBe(700)
      expect(second.more_to_pull).toBe(false)
    })
  })

  it('never moves the cursor past the last minute, so an op still being stored is sent next time', async () => {
    await withTestUser(async ({ userId, callSync }) => {
      const now = Date.now()
      const res = await callSync({ device_id: 'd1', pull_cursor: START, new_ops: [note(userId, 'fresh', at(now - 1000))] })
      expect(ids(res)).toEqual(['fresh'])
      expect(res.pull_cursor < `${String(now - 59_000).padStart(16, '0')}~`).toBe(true)
      // The overlap is re-sent (the device skips it by id).
      const again = await callSync({ device_id: 'd1', pull_cursor: res.pull_cursor, new_ops: [] })
      expect(ids(again)).toEqual(['fresh'])
      expect(again.more_to_pull).toBe(false)
    })
  })

  it('answers a pull cursor that is not one with a 400', async () => {
    await withTestUser(async () => {
      const { POST } = await import('../src/app/api/sync/route')
      const res = await POST(new Request('http://localhost/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_id: 'd', pull_cursor: 'garbage', new_ops: [] }) }))
      expect(res.status).toBe(400)
    })
  })
})
