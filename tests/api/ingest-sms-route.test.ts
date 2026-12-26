/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { hashSecret, makeIngestToken } from '@/lib/ingest-token'
import { HDFC_UPI_ACCOUNT_EMAIL, HDFC_UPI_RUPAY_EMAIL } from '../fixtures/sms-agent-cases'

type Row = Record<string, unknown>
let prefsRow: Row | null = null
const opLog: Row[] = []
const pushRows: Row[] = []
let accountsRows: Row[] = []
let categoriesRows: Row[] = []
let moneyRows: Row[] = []

/** The simple where() forms the route uses, applied to fake rows. */
function matches(r: Row, conds: Array<{ col: string; op: string; val: unknown }>): boolean {
  return conds.every(({ col, op, val }) =>
    op === '=' ? r[col] === val
    : op === 'is' ? (val === null ? r[col] == null : r[col] === val)
    : op === '>=' ? String(r[col]) >= String(val)
    : op === '<=' ? String(r[col]) <= String(val)
    : op === 'in' ? (val as unknown[]).includes(r[col])
    : true)
}

function makeFakeDb() {
  return {
    selectFrom: (table: string) => {
      let idVal: unknown
      const conditions: Array<{ col: string; op: string; val: unknown }> = []
      const b: any = {
        where: (c: string, o: string, v: unknown) => {
          if (c === 'id') idVal = v
          conditions.push({ col: c, op: o, val: v })
          return b
        },
        select: () => b,
        selectAll: () => b,
        executeTakeFirst: async () => {
          if (table === 'op_log') return opLog.find(o => o.id === idVal) ?? null
          if (table === 'user_prefs') return prefsRow
          return null
        },
        execute: async () => {
          if (table === 'accounts') {
            let result = [...accountsRows]
            for (const cond of conditions) {
              if (cond.col === 'user_id' && cond.op === '=') {
                result = result.filter(r => r.user_id === cond.val)
              }
              if (cond.col === 'deleted_at' && cond.op === 'is') {
                if (cond.val === null) {
                  result = result.filter(r => !r.deleted_at)
                }
              }
            }
            return result
          }
          // The route narrows in SQL; ruleCategory re-checks archived/deleted, so all rows are returned.
          if (table === 'categories') return categoriesRows.filter(r => r.user_id === U)
          if (table === 'money_entries') return moneyRows.filter(r => matches(r, conditions))
          return []
        },
      }
      return b
    },
    insertInto: (table: string) => ({
      values: (v: Row) => {
        const r: any = { execute: async () => { (table === 'push_notifications' ? pushRows : opLog).push(v) }, onConflict: () => r }
        return r
      },
    }),
  } as any
}

let currentFakeDb: any
const parseSmsMock = vi.fn()

const cfEnv: Record<string, unknown> = { DB: null, GROQ_API_KEY: 'k' }
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: cfEnv }) }))
vi.mock('@/lib/db', () => ({ createDb: () => currentFakeDb }))
vi.mock('@/lib/agents/llm-client', () => ({ makeGroqClient: () => ({}) }))
vi.mock('@/lib/agents/sms-agent', () => ({ parseSms: (...a: unknown[]) => parseSmsMock(...a) }))
const materializeMock = vi.fn(async (..._a: unknown[]) => {})
vi.mock('@/lib/materialize', () => ({ materializeRow: (...a: unknown[]) => materializeMock(...a) }))

const sendPushMock = vi.fn(async (..._a: unknown[]) => ({ sent: 1, pruned: 0 }))
vi.mock('@/lib/web-push', () => ({ sendPushToUser: (...a: unknown[]) => sendPushMock(...a) }))

const consumeRateLimitMock = vi.fn(async (..._a: unknown[]) => ({ allowed: true, retryAfter: null as number | null }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig<typeof import('@/lib/rate-limit')>()), consumeRateLimit: (...a: unknown[]) => consumeRateLimitMock(...a) }))

const { POST } = await import('@/app/api/ingest/sms/route')

const U = 'user-1'
let goodToken = ''

function req(token: string, text: string) {
  return new Request('http://x/api/ingest/sms', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

function reqS(token: string, text: string, source?: string) {
  return new Request('http://x/api/ingest/sms', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(source === undefined ? { text } : { text, source }),
  })
}

function storedPayload() {
  return JSON.parse(String(opLog[0].payload)) as { source: string; raw_input: string }
}

describe('POST /api/ingest/sms', () => {
  beforeEach(async () => {
    consumeRateLimitMock.mockClear()
    opLog.length = 0
    pushRows.length = 0
    accountsRows.length = 0
    categoriesRows = []
    moneyRows = []
    parseSmsMock.mockReset()
    sendPushMock.mockClear()
    currentFakeDb = makeFakeDb()
    const { token, secret } = makeIngestToken(U)
    goodToken = token
    prefsRow = { user_id: U, primary_currency: 'INR', tz: 'Asia/Kolkata', sms_ingest_token_hash: await hashSecret(secret) }
  })

  it('rejects a bad token (403, no op)', async () => {
    const res = await POST(req('pulse_sms_user-1_wrongsecret', 'Rs.500 debited AMAZON'))
    expect(res.status).toBe(403)
    expect(opLog).toHaveLength(0)
  })

  it('creates one money op for a transaction', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const res = await POST(req(goodToken, 'Rs.500 debited AMAZON'))
    const body = await res.json() as { ok: boolean; added: boolean }
    expect(res.status).toBe(200)
    expect(body.added).toBe(true)
    expect(opLog).toHaveLength(1)
    expect(opLog[0].entity_kind).toBe('money')
    expect(String(opLog[0].entity_id).startsWith('sms-')).toBe(true)
  })

  it('an alert for a payment a recurring rule already recorded fills in that entry instead of adding one', async () => {
    const now = new Date().toISOString()
    moneyRows = [{ id: 'recur-entry-r1-x', user_id: U, source: 'recurring', raw_input: null, direction: 'out', amount: 1000000, currency: 'INR', occurred_at: now, account_id: null, merchant: null, deleted_at: null }]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 1000000, currency: 'INR', direction: 'out', merchant: 'BIKE FINANCE' })
    const res = await POST(req(goodToken, 'Rs.10,000 debited towards BIKE FINANCE EMI'))
    const body = await res.json() as { added: boolean; matched?: boolean }
    expect(body).toMatchObject({ added: false, matched: true })
    expect(opLog).toHaveLength(1)
    expect(opLog[0]).toMatchObject({ op_type: 'update', entity_id: 'recur-entry-r1-x', entity_kind: 'money' })
    expect(JSON.parse(String(opLog[0].payload))).toMatchObject({ raw_input: 'Rs.10,000 debited towards BIKE FINANCE EMI', merchant: 'BIKE FINANCE' })
    expect(sendPushMock).not.toHaveBeenCalled()
    // Sent again, the alert is caught by the usual duplicate check.
    expect(((await (await POST(req(goodToken, 'Rs.10,000 debited towards BIKE FINANCE EMI'))).json()) as { added: boolean }).added).toBe(false)
    expect(opLog).toHaveLength(1)
  })

  it('a different amount, or an entry already matched, is not a twin', async () => {
    const now = new Date().toISOString()
    moneyRows = [
      { id: 'a', user_id: U, source: 'recurring', raw_input: null, direction: 'out', amount: 999900, currency: 'INR', occurred_at: now, account_id: null, deleted_at: null },
      { id: 'b', user_id: U, source: 'recurring', raw_input: 'already matched', direction: 'out', amount: 1000000, currency: 'INR', occurred_at: now, account_id: null, deleted_at: null },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 1000000, currency: 'INR', direction: 'out', merchant: 'BIKE FINANCE' })
    const body = await (await POST(req(goodToken, 'Rs.10,000 debited towards BIKE FINANCE'))).json() as { added: boolean }
    expect(body.added).toBe(true)
    expect(opLog[0].op_type).toBe('create')
  })

  it('skips a non-transaction (added:false, no op)', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: false })
    const res = await POST(req(goodToken, 'Your OTP is 1234'))
    const body = await res.json() as { added: boolean }
    expect(body.added).toBe(false)
    expect(opLog).toHaveLength(0)
  })

  it('is idempotent: re-POSTing the same SMS makes no duplicate', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const first = await (await POST(req(goodToken, 'Rs.500 debited AMAZON'))).json() as { added: boolean }
    expect(first.added).toBe(true)
    const second = await (await POST(req(goodToken, 'Rs.500 debited AMAZON'))).json() as { added: boolean }
    expect(second.added).toBe(false)
    expect(opLog).toHaveLength(1)
  })

  it("stores source 'email' when the body says so", async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const res = await POST(reqS(goodToken, 'debited Rs.500 AMAZON via email', 'email'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(storedPayload().source).toBe('email')
  })

  // From 1 Jan 2027 HDFC stops texting UPI payments of Rs 500 or less; the email
  // forwarded by the Apps Script is then the only alert for them.
  it('records a small HDFC UPI debit from its email alert, account and RuPay card alike', async () => {
    parseSmsMock
      .mockResolvedValueOnce({ is_transaction: true, amount: 4200, currency: 'INR', direction: 'out', merchant: 'EXAMPLE TEA STALL' })
      .mockResolvedValueOnce({ is_transaction: true, amount: 12000, currency: 'INR', direction: 'out', merchant: null })
    for (const text of [HDFC_UPI_ACCOUNT_EMAIL, HDFC_UPI_RUPAY_EMAIL]) {
      const res = await POST(reqS(goodToken, text, 'email'))
      expect(res.status).toBe(200)
      expect((await res.json() as { added: boolean }).added).toBe(true)
    }
    expect(parseSmsMock.mock.calls.map(c => (c[0] as { text: string }).text)).toEqual([HDFC_UPI_ACCOUNT_EMAIL, HDFC_UPI_RUPAY_EMAIL])
    expect(opLog).toHaveLength(2)
    const payloads = opLog.map(o => JSON.parse(String(o.payload)) as { amount: number; direction: string; source: string; raw_input: string })
    expect(payloads.map(p => [p.amount, p.direction, p.source])).toEqual([[4200, 'out', 'email'], [12000, 'out', 'email']])
    expect(payloads[1].raw_input).toBe(HDFC_UPI_RUPAY_EMAIL)
  })

  it("falls back to 'sms' for an unknown source (whitelist)", async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    await POST(reqS(goodToken, 'debited Rs.500 AMAZON evil', 'evil'))
    expect(storedPayload().source).toBe('sms')
  })

  it("defaults to 'sms' when source is omitted", async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    await POST(reqS(goodToken, 'debited Rs.500 AMAZON plain'))
    expect(storedPayload().source).toBe('sms')
  })

  it('clips the body to 4000 chars before store', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const long = 'debited Rs.500 AMAZON ' + 'x'.repeat(5000)
    await POST(reqS(goodToken, long, 'email'))
    expect(storedPayload().raw_input.length).toBe(4000)
  })

  it('returns 503 (retryable), NOT 500, when the parser throws (Groq rate-limit)', async () => {
    parseSmsMock.mockRejectedValue(Object.assign(new Error('rate limited'), { status: 429 }))
    const res = await POST(reqS(goodToken, 'Rs.500 debited AMAZON'))
    expect(res.status).toBe(503)
    expect(opLog).toHaveLength(0)
  })

  it('dryRun returns the parsed agent output + payload and writes NO op', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    const dryReq = new Request('http://x/api/ingest/sms', {
      method: 'POST',
      headers: { authorization: `Bearer ${goodToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Rs.475 spent CRUNCHYROLL', source: 'email', dryRun: true }),
    })
    const res = await POST(dryReq)
    const body = await res.json() as { ok: boolean; dryRun: boolean; agentOut: { amount: number }; payload: { source: string } }
    expect(res.status).toBe(200)
    expect(body.dryRun).toBe(true)
    expect(body.agentOut.amount).toBe(47500)
    expect(body.payload.source).toBe('email')
    expect(opLog).toHaveLength(0)
  })

  it('sends ONE categorize push on a new ingest (added:true)', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    const res = await POST(reqS(goodToken, 'Rs.475 spent CRUNCHYROLL', 'email'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(pushRows).toHaveLength(1)
    expect(String(pushRows[0].url)).toContain('/app?categorize=')
    expect(String(pushRows[0].title)).toContain('CRUNCHYROLL')
    expect(sendPushMock).toHaveBeenCalledTimes(1)
  })

  it('does NOT push for a non-transaction (added:false)', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: false })
    await POST(reqS(goodToken, 'Your OTP is 1234', 'email'))
    expect(pushRows).toHaveLength(0)
    expect(sendPushMock).not.toHaveBeenCalled()
  })

  it('does NOT push on a dedup re-POST', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    await POST(reqS(goodToken, 'Rs.475 spent CRUNCHYROLL dup', 'email'))
    sendPushMock.mockClear(); pushRows.length = 0
    const res2 = await POST(reqS(goodToken, 'Rs.475 spent CRUNCHYROLL dup', 'email'))
    expect((await res2.json() as { added: boolean }).added).toBe(false)
    expect(pushRows).toHaveLength(0)
    expect(sendPushMock).not.toHaveBeenCalled()
  })

  it('does NOT push in dryRun', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    const dry = new Request('http://x/api/ingest/sms', {
      method: 'POST',
      headers: { authorization: `Bearer ${goodToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Rs.475 spent CRUNCHYROLL dry', source: 'email', dryRun: true }),
    })
    await POST(dry)
    expect(pushRows).toHaveLength(0)
    expect(sendPushMock).not.toHaveBeenCalled()
  })

  it('still returns added:true AND sends the push when the server projection fails', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    materializeMock.mockRejectedValueOnce(new Error('CHECK constraint failed: source IN (...)'))
    sendPushMock.mockClear()
    const res = await POST(reqS(goodToken, 'Rs.475 spent CRUNCHYROLL projection-down', 'email'))
    expect(res.status).toBe(200)
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(opLog).toHaveLength(1)
    expect(sendPushMock).toHaveBeenCalledTimes(1)
  })

  it('still returns added:true when the push send throws', async () => {
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    sendPushMock.mockRejectedValueOnce(new Error('push down'))
    const res = await POST(reqS(goodToken, 'Rs.475 spent CRUNCHYROLL boom', 'email'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(opLog).toHaveLength(1)
  })

  it('sets account_id when account match_hints match the text', async () => {
    accountsRows = [
      { id: 'acc-1', user_id: U, name: 'HDFC Card', match_hints: '5678, hdfc', is_archived: 0, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const res = await POST(reqS(goodToken, 'Spent Rs 500 on HDFC Card XX5678'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(opLog).toHaveLength(1)
    const payload = JSON.parse(String(opLog[0].payload)) as { account_id?: string }
    expect(payload.account_id).toBe('acc-1')
  })

  it('sets account_id to null when no account matches', async () => {
    accountsRows = [
      { id: 'acc-1', user_id: U, name: 'HDFC Card', match_hints: '5678', is_archived: 0, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const res = await POST(reqS(goodToken, 'Spent Rs 500 on AMEX Card'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(opLog).toHaveLength(1)
    const payload = JSON.parse(String(opLog[0].payload)) as { account_id?: unknown }
    expect(payload.account_id).toBeNull()
  })

  it('does not match archived accounts even if hints match', async () => {
    accountsRows = [
      { id: 'acc-1', user_id: U, name: 'Old Card', match_hints: 'hdfc', is_archived: 1, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
      { id: 'acc-2', user_id: U, name: 'Active Card', match_hints: 'amex', is_archived: 0, deleted_at: null, created_at: '2026-01-02T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const res = await POST(reqS(goodToken, 'Spent Rs 500 on HDFC Card'))
    expect((await res.json() as { added: boolean }).added).toBe(true)
    expect(opLog).toHaveLength(1)
    const payload = JSON.parse(String(opLog[0].payload)) as { account_id?: unknown }
    expect(payload.account_id).toBeNull()
  })

  it('includes matched account_id in dryRun response', async () => {
    accountsRows = [
      { id: 'acc-1', user_id: U, name: 'HDFC Card', match_hints: '5678', is_archived: 0, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 50000, currency: 'INR', direction: 'out', merchant: 'AMAZON' })
    const dryReq = new Request('http://x/api/ingest/sms', {
      method: 'POST',
      headers: { authorization: `Bearer ${goodToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Spent Rs 500 on HDFC Card XX5678', dryRun: true }),
    })
    const res = await POST(dryReq)
    const body = await res.json() as { payload?: { account_id?: string } }
    expect(body.payload?.account_id).toBe('acc-1')
  })

  it('matches by the last-4 in the account NAME when no hints are set', async () => {
    accountsRows = [
      { id: 'acc-debit', user_id: U, name: 'HDFC Debit 1234', match_hints: null, is_archived: 0, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
      { id: 'acc-neo', user_id: U, name: 'Travel 4417', match_hints: null, is_archived: 0, deleted_at: null, created_at: '2026-01-02T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 47500, currency: 'INR', direction: 'out', merchant: 'CRUNCHYROLL' })
    await POST(reqS(goodToken, 'Rs.475.00 spent on your HDFC Bank Credit Card ending 4417 at CRUNCHYROLL'))
    const payload = JSON.parse(String(opLog[0].payload)) as { account_id?: string }
    expect(payload.account_id).toBe('acc-neo')
  })

  it('does not tag an account whose last-4 only appears as the amount', async () => {
    accountsRows = [
      { id: 'acc-neo', user_id: U, name: 'Travel 4417', match_hints: null, is_archived: 0, deleted_at: null, created_at: '2026-01-02T00:00:00Z' },
    ]
    parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 441700, currency: 'INR', direction: 'out', merchant: 'SHOP' })
    await POST(reqS(goodToken, 'Rs 4417.00 debited at SHOP'))
    const payload = JSON.parse(String(opLog[0].payload)) as { account_id?: unknown }
    expect(payload.account_id).toBeNull()
  })
  describe('category rules ("Always file X under Y")', () => {
    const groceries = { id: 'c-groc', user_id: U, name: 'Groceries', kind: 'spend', sort_order: 0, is_archived: 0, deleted_at: null, match_merchants: '["INDBAZAAR"]' }

    it('files an alert from a merchant with a rule, and the push says where', async () => {
      categoriesRows = [groceries]
      parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 61000, currency: 'INR', direction: 'out', merchant: 'IND BAZAAR' })
      await POST(reqS(goodToken, 'Rs.610 spent at IND BAZAAR', 'email'))
      const payload = JSON.parse(String(opLog[0].payload)) as { category_id?: unknown }
      expect(payload.category_id).toBe('c-groc')
      expect(pushRows[0].body).toBe('Filed under Groceries')
    })

    it('leaves it unfiled for another merchant, for money in, or when the category is archived', async () => {
      categoriesRows = [groceries]
      parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 61000, currency: 'INR', direction: 'out', merchant: 'DMART' })
      await POST(reqS(goodToken, 'Rs.610 spent at DMART'))
      parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 61000, currency: 'INR', direction: 'in', merchant: 'INDBAZAAR' })
      await POST(reqS(goodToken, 'Rs.610 refund from INDBAZAAR'))
      categoriesRows = [{ ...groceries, is_archived: 1 }]
      parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 61000, currency: 'INR', direction: 'out', merchant: 'INDBAZAAR' })
      await POST(reqS(goodToken, 'Rs.610 spent at INDBAZAAR'))
      expect(opLog.map(o => (JSON.parse(String(o.payload)) as { category_id: unknown }).category_id)).toEqual([null, null, null])
      expect(pushRows.map(r => r.body)).toEqual(['Tap to set a category', 'Tap to set a category', 'Tap to set a category'])
    })

    it('still records the entry, unfiled, when the rule lookup fails', async () => {
      const db = makeFakeDb()
      const inner = db.selectFrom
      db.selectFrom = (t: string) => {
        if (t !== 'categories') return inner(t)
        const b: any = { where: () => b, select: () => b, execute: async () => { throw new Error('D1 down') } }
        return b
      }
      currentFakeDb = db
      parseSmsMock.mockResolvedValue({ is_transaction: true, amount: 61000, currency: 'INR', direction: 'out', merchant: 'INDBAZAAR' })
      const res = await POST(reqS(goodToken, 'Rs.610 spent at INDBAZAAR rule-down'))
      expect((await res.json() as { added: boolean }).added).toBe(true)
      expect((JSON.parse(String(opLog[0].payload)) as { category_id: unknown }).category_id).toBeNull()
    })
  })
})

describe('POST /api/ingest/sms — rate limit', () => {
  beforeEach(async () => {
    parseSmsMock.mockReset()
    consumeRateLimitMock.mockClear()
    currentFakeDb = makeFakeDb()
    const { token, secret } = makeIngestToken(U)
    goodToken = token
    prefsRow = { user_id: U, primary_currency: 'INR', tz: 'Asia/Kolkata', sms_ingest_token_hash: await hashSecret(secret) }
  })

  it('counts per user, per minute and per day, after the token check', async () => {
    parseSmsMock.mockResolvedValue({ kind: 'not_transaction' })
    await POST(req(goodToken, 'Rs 100 debited'))
    expect(consumeRateLimitMock.mock.calls.map(c => c[1])).toEqual([`ingest:minute:${U}`, `ingest:day:${U}`])
    expect(consumeRateLimitMock.mock.calls[0][2]).toEqual({ window: 60, max: 30 })

    consumeRateLimitMock.mockClear()
    const bad = await POST(req('lp_bad.token', 'x'))
    expect(bad.status).toBe(403)
    expect(consumeRateLimitMock).not.toHaveBeenCalled()
  })

  it('answers 429 with Retry-After before any Groq call once the limit is used up', async () => {
    consumeRateLimitMock.mockResolvedValueOnce({ allowed: false, retryAfter: 17 })
    const res = await POST(req(goodToken, 'Rs 100 debited'))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('17')
    expect(parseSmsMock).not.toHaveBeenCalled()
  })
})

describe('POST /api/ingest/sms — per-IP limit before the token lookup', () => {
  const ipReq = (token: string, ip: string | null) => new Request('http://x/api/ingest/sms', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(ip ? { 'cf-connecting-ip': ip } : {}) },
    body: JSON.stringify({ text: 'Rs 100 debited' }),
  })
  let lookups = 0
  beforeEach(async () => {
    parseSmsMock.mockReset()
    parseSmsMock.mockResolvedValue({ kind: 'not_transaction' })
    const db = makeFakeDb()
    lookups = 0
    const select = db.selectFrom
    db.selectFrom = (t: string) => { if (t === 'user_prefs') lookups++; return select(t) }
    currentFakeDb = db
    const { token, secret } = makeIngestToken(U)
    goodToken = token
    prefsRow = { user_id: U, primary_currency: 'INR', tz: 'Asia/Kolkata', sms_ingest_token_hash: await hashSecret(secret) }
  })
  afterEach(() => { delete cfEnv.INGEST_IP_LIMIT })

  it('answers 429 without reading D1 once an IP is over the limit', async () => {
    const limit = vi.fn(async () => ({ success: false }))
    cfEnv.INGEST_IP_LIMIT = { limit }
    const res = await POST(ipReq('pulse_sms_user-1_guess', '203.0.113.9'))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('60')
    expect(limit).toHaveBeenCalledWith({ key: 'ingest:203.0.113.9' })
    expect(lookups).toBe(0)
  })

  it('goes on to the token check while the IP is under the limit', async () => {
    cfEnv.INGEST_IP_LIMIT = { limit: async () => ({ success: true }) }
    expect((await POST(ipReq('pulse_sms_user-1_guess', '203.0.113.9'))).status).toBe(403)
    expect((await POST(ipReq(goodToken, '203.0.113.9'))).status).toBe(200)
    expect(lookups).toBe(2)
  })

  it('fails open: no binding, no IP, or a binding error still reaches the token check', async () => {
    expect((await POST(ipReq(goodToken, '203.0.113.9'))).status).toBe(200)
    cfEnv.INGEST_IP_LIMIT = { limit: vi.fn(async () => ({ success: false })) }
    expect((await POST(ipReq(goodToken, null))).status).toBe(200)
    cfEnv.INGEST_IP_LIMIT = { limit: async () => { throw new Error('binding down') } }
    expect((await POST(ipReq(goodToken, '203.0.113.9'))).status).toBe(200)
  })

  it('a token that does not even parse is refused before the limit is counted', async () => {
    const limit = vi.fn(async () => ({ success: true }))
    cfEnv.INGEST_IP_LIMIT = { limit }
    expect((await POST(ipReq('nonsense', '203.0.113.9'))).status).toBe(403)
    expect(limit).not.toHaveBeenCalled()
  })
})
