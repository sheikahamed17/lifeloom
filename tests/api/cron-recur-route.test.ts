import { describe, it, expect, vi, beforeEach } from 'vitest'

const TEST_SECRET = 'test-cron-secret-1234567890abcdefghij'

const dueRules = [
  {
    id: 'rule-1', user_id: 'u1',
    amount: 2500000, currency: 'INR', direction: 'out',
    category_id: 'cat-rent', description: 'rent',
    period: 'monthly', interval_count: 1,
    anchor_at: '2026-05-01T00:00:00.000Z',
    next_due_at: '2026-06-01T00:00:00.000Z',
    end_condition_kind: 'never', end_until: null, end_count: null,
    occurrences_so_far: 1,
    is_active: 1,
    field_hlcs: '{}',
    deleted_at: null,
    created_at: '2026-05-01T00:00:00.000Z',
    updated_at: '2026-05-01T00:00:00.000Z',
  },
]

const inserts: unknown[] = []
// Entries already imported from email/SMS, for the twin check (filtered by the route's where() calls).
let moneyRows: Record<string, unknown>[] = []
const updates: unknown[] = []

// Toggleable: when true, op_log existence check returns a row (simulating
// "this cron-emit op was already applied" — the route MUST short-circuit).
let opLogExists = false

const fakeDb = {
  selectFrom: (table: string) => {
    if (table === 'recurring_rules') {
      return {
        where: () => ({
          where: () => ({
            where: () => ({
              selectAll: () => ({
                limit: () => ({
                  execute: async () => dueRules,
                }),
              }),
              select: () => ({
                executeTakeFirst: async () => dueRules[0] ?? undefined,
              }),
            }),
          }),
          select: () => ({
            executeTakeFirst: async () => dueRules[0] ?? undefined,
          }),
        }),
      }
    }
    if (table === 'money_entries') {
      const conds: Array<[string, string, unknown]> = []
      const chain: { where: (c: string, o: string, v: unknown) => typeof chain; select: () => typeof chain; execute: () => Promise<Record<string, unknown>[]> } = {
        where: (c: string, o: string, v: unknown) => { conds.push([c, o, v]); return chain },
        select: () => chain,
        execute: async () => moneyRows.filter(r => conds.every(([c, o, v]) =>
          o === '=' ? r[c] === v : o === 'is' ? r[c] == null : o === 'in' ? (v as unknown[]).includes(r[c])
          : o === '>=' ? String(r[c]) >= String(v) : o === '<=' ? String(r[c]) <= String(v) : true)),
      }
      return chain
    }
    // For op_log queries
    return {
      where: () => ({
        select: () => ({
          executeTakeFirst: async () => opLogExists ? { id: 'existing-op' } : undefined,
        }),
      }),
    }
  },
  insertInto: (table: string) => ({
    values: (v: unknown) => ({
      onConflict: () => ({ execute: async () => { inserts.push({ table, v }) } }),
      execute: async () => { inserts.push({ table, v }) },
    }),
  }),
  updateTable: (table: string) => ({
    set: (v: unknown) => ({ where: () => ({ execute: async () => { updates.push({ table, v }) } }) }),
  }),
}

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: { DB: null, CRON_SECRET: TEST_SECRET } }),
}))
vi.mock('@/lib/db', () => ({ createDb: () => fakeDb }))
// The rule's progress is written as an op and materialized; record what was materialized.
const materialized: { entity_kind: string; op_type: string; payload: Record<string, unknown> }[] = []
vi.mock('@/lib/materialize', () => ({
  materializeRow: async (_db: unknown, op: { entity_kind: string; op_type: string; payload: Record<string, unknown> }) => { materialized.push(op) },
}))

const { POST } = await import('@/app/api/cron/recur/route')

function cronReq(secret = TEST_SECRET) {
  return new Request('http://x/api/cron/recur', {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}` },
  })
}

describe('/api/cron/recur', () => {
  beforeEach(() => {
    inserts.length = 0
    updates.length = 0
    materialized.length = 0
    moneyRows = []
    opLogExists = false
  })

  it('rejects requests without an Authorization header', async () => {
    const res = await POST(new Request('http://x/api/cron/recur', { method: 'POST' }))
    expect(res.status).toBe(403)
  })

  it('rejects requests with the wrong bearer secret', async () => {
    const res = await POST(cronReq('wrong-secret-12345678901234567890abcd'))
    expect(res.status).toBe(403)
  })

  it('processes a due rule: inserts an op_log row + a money_entries row + updates the rule', async () => {
    const res = await POST(cronReq())
    expect(res.status).toBe(200)
    const body = await res.json() as { processed: number }
    expect(body.processed).toBeGreaterThanOrEqual(1)
    expect(inserts.some(i => (i as { table: string }).table === 'op_log')).toBe(true)
    expect(inserts.some(i => (i as { table: string }).table === 'money_entries')).toBe(true)
    // Progress goes out as a synced op (devices learn it), not a bare table update.
    expect(updates.some(u => (u as { table: string }).table === 'recurring_rules')).toBe(false)
    const adv = materialized.find(op => op.entity_kind === 'recurring')
    expect(adv?.op_type).toBe('update')
    expect(adv?.payload).toMatchObject({ occurrences_so_far: expect.any(Number), is_active: 1 })
    const advRow = inserts.find(i => (i as { table: string; v: { id: string } }).table === 'op_log' && (i as { v: { id: string } }).v.id.startsWith('recur-adv-rule-1-'))
    expect(advRow).toBeTruthy()
  })

  it('a due payment already imported from a bank alert is linked to the rule instead of added again', async () => {
    moneyRows = [{ id: 'imp-1', user_id: 'u1', source: 'email', recurring_rule_id: null, direction: 'out', amount: 2500000, currency: 'INR', occurred_at: '2026-06-02T09:00:00.000Z', account_id: 'bank', category_id: null, repays_loan_id: null, description: null, deleted_at: null }]
    await POST(cronReq())
    const link = inserts.find(i => (i as { table: string; v: { entity_id: string } }).table === 'op_log' && (i as { v: { entity_id: string } }).v.entity_id === 'imp-1') as { v: { id: string; op_type: string; payload: string } } | undefined
    expect(link?.v.op_type).toBe('update')
    expect(link?.v.id).toBe('recur-rule-1-2026-06-01T00:00:00.000Z')
    expect(JSON.parse(link!.v.payload)).toEqual({ recurring_rule_id: 'rule-1', category_id: 'cat-rent', description: 'rent' })
    // June is that entry; the later months, which no alert matched, are added as usual.
    const created = inserts.filter(i => (i as { table: string }).table === 'money_entries') as { v: { occurred_at: string } }[]
    expect(created.some(c => c.v.occurred_at === '2026-06-01T00:00:00.000Z')).toBe(false)
    expect(created.some(c => c.v.occurred_at === '2026-07-01T00:00:00.000Z')).toBe(true)
  })

  it('is idempotent: if the op_log already has the recur op id, emit nothing', async () => {
    opLogExists = true
    const res = await POST(cronReq())
    expect(res.status).toBe(200)
    // No entry is written again; only the rule's progress op (stable id, so a
    // re-run is a no-op insert) records where the rule now stands.
    const opIds = inserts.filter(i => (i as { table: string }).table === 'op_log').map(i => (i as { v: { id: string } }).v.id)
    expect(opIds.every(id => id.startsWith('recur-adv-'))).toBe(true)
    expect(inserts.some(i => (i as { table: string }).table === 'money_entries')).toBe(false)
  })
})
