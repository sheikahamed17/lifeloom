/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TEST_SECRET = 'test-cron-secret-1234567890abcdefghij'
type Row = Record<string, unknown>

const sendPushMock = vi.fn().mockResolvedValue({ sent: 1, pruned: 0 })
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { DB: null, CRON_SECRET: TEST_SECRET } }) }))
vi.mock('@/lib/web-push', () => ({ sendPushToUser: sendPushMock }))

let state: {
  budgets: Row[]; money: Row[]; prefs: Row[]; notifs: Row[]; categories: Row[]; shares?: Row[]
}
const inserted: Row[] = []

function makeFakeDb() {
  const rowsFor = (t: string) =>
    t === 'budgets' ? state.budgets
    : t === 'money_entries' ? state.money
    : t === 'user_prefs' ? state.prefs
    : t === 'push_notifications' ? state.notifs
    : t === 'categories' ? state.categories
    : t === 'expense_shares' ? (state.shares ?? [])
    : t === 'fx_rates' ? [] : []
  const chain = (table: string) => {
    const wheres: Array<[string, string, unknown]> = []
    const c: any = {
      where: (col: string, op: string, val: unknown) => { wheres.push([col, op, val]); return c },
      select: () => c, selectAll: () => c,
      execute: async () => rowsFor(table).filter(r => wheres.every(([k, op, v]) =>
        op === 'is' && v === null ? r[k] == null : op === '=' ? r[k] === v : true)),
      executeTakeFirst: async () => {
        const list = rowsFor(table).filter(r => wheres.every(([k, op, v]) =>
          op === 'is' && v === null ? r[k] == null : op === '=' ? r[k] === v : true))
        if (table === 'push_notifications') {
          const [, op, id] = wheres.find(([k]) => k === 'id') ?? []
          const uid = wheres.find(([k]) => k === 'user_id')?.[2]
          return state.notifs.find(n => (op === 'in' ? (id as unknown[]).includes(n.id) : n.id === id) && (uid === undefined || n.user_id === uid)) ?? null
        }
        return list[0] ?? null
      },
    }
    return c
  }
  return {
    selectFrom: chain,
    insertInto: () => ({ values: (v: Row) => ({ execute: async () => { inserted.push(v); state.notifs.push(v) } }) }),
  } as any
}
let fakeDb: any
vi.mock('@/lib/db', () => ({ createDb: () => fakeDb }))

const { POST } = await import('@/app/api/cron/budgets/route')
const req = (secret = TEST_SECRET) => new Request('http://x/api/cron/budgets', { method: 'POST', headers: { authorization: `Bearer ${secret}` } })

describe('/api/cron/budgets', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    inserted.length = 0
    state = {
      budgets: [{ id: 'cat-1', user_id: 'u1', category_id: 'cat-1', amount: 100000, currency: 'INR', deleted_at: null }],
      money: [{ id: 'm1', user_id: 'u1', category_id: 'cat-1', amount: 100000, currency: 'INR', direction: 'out', occurred_at: new Date().toISOString(), deleted_at: null }],
      prefs: [{ user_id: 'u1', primary_currency: 'INR', tz: 'Asia/Kolkata' }],
      notifs: [],
      categories: [{ id: 'cat-1', user_id: 'u1', name: 'Food' }],
    }
    fakeDb = makeFakeDb()
  })

  it('rejects without auth', async () => {
    expect((await POST(new Request('http://x/api/cron/budgets', { method: 'POST' }))).status).toBe(403)
  })
  it('creates 80% and 100% alerts when a budget is fully spent', async () => {
    const res = await POST(req())
    const body = await res.json() as { alerts_created: number }
    expect(body.alerts_created).toBe(2)   // 80 + 100 both crossed at 100%
    expect(sendPushMock).toHaveBeenCalledTimes(1)
  })
  it('is idempotent (second run inserts nothing)', async () => {
    await POST(req())
    inserted.length = 0
    const res = await POST(req())
    const body = await res.json() as { alerts_created: number }
    expect(body.alerts_created).toBe(0)
  })
  it('a shared entry counts only your share: half the rent owed by someone else stays under 80%', async () => {
    // Budget 1000, rent 1000 of which 600 is owed by a flatmate → your share 400 = 40%.
    state.shares = [{ id: 's1', user_id: 'u1', money_entry_id: 'm1', person_id: 'p1', amount: 60000, settled_at: null, settled_account_id: null, deleted_at: null }]
    const res = await POST(req())
    const body = await res.json() as { alerts_created: number }
    expect(body.alerts_created).toBe(0)
    // Settling the share does not change spend: still no alert.
    state.shares = [{ ...state.shares[0], settled_at: new Date().toISOString(), settled_account_id: 'acc' }]
    expect(((await (await POST(req())).json()) as { alerts_created: number }).alerts_created).toBe(0)
  })
  it('a card bill payment filed under the budget category does not count toward it', async () => {
    // The whole budget "spent" by a CRED payment of the card's bill: not spending, so no alert.
    state.money = [{ ...state.money[0], account_id: 'acc-bank', pays_account_id: 'acc-card' }]
    expect(((await (await POST(req())).json()) as { alerts_created: number }).alerts_created).toBe(0)
  })
  it('no alert below 80%', async () => {
    state.money = [{ ...state.money[0], amount: 70000 }]
    const res = await POST(req())
    const body = await res.json() as { alerts_created: number }
    expect(body.alerts_created).toBe(0)
  })
  it('JPY-primary user gets whole-yen figures in notification (not 100x too small)', async () => {
    // Set up JPY-primary user with JPY budget of 500000 and spending of 500000 (100%)
    state.prefs = [{ user_id: 'u1', primary_currency: 'JPY', tz: 'Asia/Tokyo' }]
    state.budgets = [{ id: 'cat-1', user_id: 'u1', category_id: 'cat-1', amount: 500000, currency: 'JPY', deleted_at: null }]
    state.money = [{ id: 'm1', user_id: 'u1', category_id: 'cat-1', amount: 500000, currency: 'JPY', direction: 'out', occurred_at: new Date().toISOString(), deleted_at: null }]

    const res = await POST(req())
    const body = await res.json() as { alerts_created: number }
    expect(body.alerts_created).toBe(2)   // 80% and 100% thresholds crossed

    // Assert notification bodies contain whole-yen figures (500000, not 5000 which would be the incorrect 100x division)
    const monthKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit',
    }).format(new Date()).replace(/(\d{4})-(\d{2})/, '$1-$2')
    const notif100 = state.notifs.find(n => n.id === `budget-u1-cat-1-${monthKey}-100`)
    expect(notif100?.body).toBe('500000 of 500000 this month')
  })

  it('another account can neither see your category name nor suppress your alerts', async () => {
    // u2 budgets u1's category id (ids are chosen by clients) and spends on it.
    state.budgets.push({ id: 'cat-1', user_id: 'u2', category_id: 'cat-1', amount: 1000, currency: 'INR', deleted_at: null })
    state.money.push({ id: 'm2', user_id: 'u2', category_id: 'cat-1', amount: 10000, currency: 'INR', direction: 'out', occurred_at: new Date().toISOString(), deleted_at: null })
    state.prefs.push({ user_id: 'u2', primary_currency: 'INR', tz: 'Asia/Kolkata' })
    const body = await (await POST(req())).json() as { alerts_created: number }
    expect(body.alerts_created).toBe(4)   // both users get both thresholds
    const u2 = inserted.filter(n => n.user_id === 'u2')
    expect(u2).toHaveLength(2)
    for (const n of u2) expect(String(n.title)).not.toContain('Food')
    expect(inserted.filter(n => n.user_id === 'u1').map(n => n.title)).toEqual(['Budget alert: Food at 100%', 'Budget alert: Food at 100%'])
  })

  it('does not repeat an alert already sent this month under the old id', async () => {
    const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date())
    state.notifs.push({ id: `budget-cat-1-${monthKey}-80`, user_id: 'u1' }, { id: `budget-cat-1-${monthKey}-100`, user_id: 'u1' })
    expect(((await (await POST(req())).json()) as { alerts_created: number }).alerts_created).toBe(0)
  })

  it('a stored time zone the runtime does not know falls back to UTC, and one user failing does not stop the others', async () => {
    state.prefs = [{ user_id: 'u1', primary_currency: 'INR', tz: 'Not/AZone' }]
    expect(((await (await POST(req())).json()) as { alerts_created: number }).alerts_created).toBe(2)

    inserted.length = 0
    state.notifs = []
    state.budgets.unshift({ id: 'b-bad', user_id: 'u0', category_id: 'c0', amount: 1, currency: 'INR', deleted_at: null })
    const orig = fakeDb.selectFrom
    fakeDb.selectFrom = (t: string) => {
      const c = orig(t)
      if (t !== 'money_entries') return c
      const where = c.where
      c.where = (col: string, op: string, val: unknown) => { if (col === 'user_id' && val === 'u0') throw new Error('D1 hiccup'); return where(col, op, val) }
      return c
    }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(((await res.json()) as { alerts_created: number }).alerts_created).toBe(2)
    err.mockRestore()
  })

  describe('payday months', () => {
    // 2 Dec 2026 in India. Payday for December is Mon 30 Nov (last working day of November).
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-02T06:00:00Z')) })
    afterEach(() => { vi.useRealTimers() })
    const spendOn = (iso: string) => { state.money = [{ ...state.money[0], occurred_at: iso }] }
    const run = async () => ((await (await POST(req())).json()) as { alerts_created: number }).alerts_created

    it('counts spending from payday (30 Nov) in December’s budget', async () => {
      spendOn('2026-11-30T06:00:00Z')
      state.prefs = [{ user_id: 'u1', primary_currency: 'INR', tz: 'Asia/Kolkata', payday_month: 1 }]
      expect(await run()).toBe(2)
      expect(inserted.map(n => n.id)).toContain('budget-u1-cat-1-2026-12-80')
    })

    it('leaves 30 Nov in November with calendar months', async () => {
      spendOn('2026-11-30T06:00:00Z')
      state.prefs = [{ user_id: 'u1', primary_currency: 'INR', tz: 'Asia/Kolkata', payday_month: 0 }]
      expect(await run()).toBe(0)
    })

    it('starts December on a salary logged early (27 Nov), not before it', async () => {
      state.prefs = [{ user_id: 'u1', primary_currency: 'INR', tz: 'Asia/Kolkata', payday_month: 1 }]
      state.categories.push({ id: 'cat-sal', user_id: 'u1', name: 'Salary', kind: 'income' })
      spendOn('2026-11-28T06:00:00Z')
      expect(await run()).toBe(0)
      state.money.push({ id: 'm-sal', user_id: 'u1', category_id: 'cat-sal', amount: 5000000, currency: 'INR', direction: 'in', occurred_at: '2026-11-27T05:00:00Z', deleted_at: null, settles_person_id: null })
      expect(await run()).toBe(2)
    })
  })
})
