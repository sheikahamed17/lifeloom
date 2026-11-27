import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/auth', () => ({
  getSession: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
}))

type CatRow = { id: string; name: string; kind: string; created_at: string }
const DEFAULT_CATEGORIES: CatRow[] = [{ id: 'cat-food', name: 'Food', kind: 'spend', created_at: '2026-01-01T00:00:00.000Z' }]
let categoryRows = DEFAULT_CATEGORIES

const fakeDb = {
  selectFrom: (table: string) => {
    if (table === 'user_prefs') {
      return {
        where: () => ({
          selectAll: () => ({
            executeTakeFirst: async () => ({ primary_currency: 'INR', tz: 'Asia/Kolkata' }),
          }),
        }),
      }
    }
    // categories table
    return {
      where: () => ({
        where: () => ({
          where: () => ({
            select: () => ({
              execute: async () => categoryRows,
            }),
          }),
        }),
      }),
    }
  },
}

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: { GROQ_API_KEY: 'k', DB: null } }),
}))
vi.mock('@/lib/db', () => ({ createDb: () => fakeDb }))
vi.mock('@/lib/agents/whisper', () => ({
  groqWhisper: vi.fn().mockResolvedValue({ transcript: 'spent 80 on chai', duration_ms: 1800 }),
}))
vi.mock('@/lib/agents/router', () => ({
  routeIntent: vi.fn().mockResolvedValue({ intent: 'log_money', confidence: 0.95 }),
}))
vi.mock('@/lib/agents/money-agent', () => ({
  parseMoneyEntry: vi.fn().mockResolvedValue({
    amount: 8000, currency: 'INR', direction: 'out',
    category_name: 'Food', description: 'chai',
    occurred_at: '2026-06-18T14:30:00.000Z',
  }),
}))
vi.mock('@/lib/agents/task-agent', () => ({
  parseTaskEntry: vi.fn().mockResolvedValue({
    title: 'Call mom', due_at: '2026-06-19T15:00:00.000Z', priority: 'medium',
  }),
}))
vi.mock('@/lib/agents/query-money-agent', () => ({
  parseMoneyQuery: vi.fn().mockResolvedValue({
    direction: 'out', category_name: 'Food', mode: 'total',
    bucket: 'category', period: { from: '2026-06-11T00:00:00.000Z', to: '2026-06-18T00:00:00.000Z', label: 'last week' },
  }),
}))
vi.mock('@/lib/agents/query-task-agent', () => ({
  parseTaskQuery: vi.fn().mockResolvedValue({ status: 'overdue', period: null }),
}))
vi.mock('@/lib/agents/query-learning-agent', () => ({
  parseLearningQuery: vi.fn().mockResolvedValue({ search: 'test', tags: [], period: null }),
}))
vi.mock('@/lib/agents/query-notes-agent', () => ({
  parseNotesQuery: vi.fn().mockResolvedValue({ search: 'test', tags: [], period: null }),
}))

const { POST } = await import('@/app/api/voice/route')

async function consumeSSE(res: Response): Promise<Array<Record<string, unknown>>> {
  if (!res.body) return []
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const events: Array<Record<string, unknown>> = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, nl)
      buf = buf.slice(nl + 2)
      if (raw.startsWith('data: ')) events.push(JSON.parse(raw.slice(6)))
    }
  }
  return events
}

// Real container headers: the route sniffs the first bytes and refuses anything else (415).
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81])
const MP4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20])   // ....ftypM4A_

describe('/api/voice (SSE)', () => {
  function multipartReq(blob: Blob): Request {
    const fd = new FormData()
    fd.append('audio', blob, 'voice.webm')
    return new Request('http://x/api/voice', { method: 'POST', body: fd })
  }

  it('forwards the uploaded filename to Whisper (iOS records mp4 — must not force .webm)', async () => {
    const { groqWhisper } = await import('@/lib/agents/whisper')
    const fd = new FormData()
    fd.append('audio', new Blob([MP4], { type: 'audio/mp4' }), 'voice.mp4')
    await consumeSSE(await POST(new Request('http://x/api/voice', { method: 'POST', body: fd })))
    expect(groqWhisper).toHaveBeenLastCalledWith(expect.objectContaining({ filename: 'voice.mp4' }))
  })

  it('refuses non-audio and empty uploads with 415 before any Whisper call, whatever type they claim', async () => {
    const { groqWhisper } = await import('@/lib/agents/whisper')
    vi.mocked(groqWhisper).mockClear()
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])
    for (const blob of [new Blob(['<html>hi</html>'], { type: 'text/html' }), new Blob([png], { type: 'audio/webm' }), new Blob([heic], { type: 'audio/mp4' }), new Blob([], { type: 'audio/webm' })]) {
      const res = await POST(multipartReq(blob))
      expect(res.status).toBe(415)
    }
    expect(groqWhisper).not.toHaveBeenCalled()
  })

  it('emits 4 events in order for a log_money utterance', async () => {
    const res = await POST(multipartReq(new Blob([WEBM], { type: 'audio/webm' })))
    expect(res.headers.get('content-type')).toMatch(/event-stream/)
    const events = await consumeSSE(res)
    expect(events.map(e => e.step)).toEqual(['transcribing', 'transcript', 'parsing', 'payload'])
    expect((events[1] as { text: string }).text).toBe('spent 80 on chai')
    const payload = (events[3] as { payload: { kind: string; amount: number; category_id: string } }).payload
    expect(payload.kind).toBe('money')
    expect(payload.amount).toBe(8000)
    expect(payload.category_id).toBe('cat-food')
  })

  it('picks the same category every time when the server holds same-name duplicates', async () => {
    const { parseMoneyEntry } = await import('@/lib/agents/money-agent')
    // D1 returns rows in no set order; the canonical id (what the client dedupe keeps) must win
    categoryRows = [
      { id: 'uuid-dup', name: 'Food', kind: 'spend', created_at: '2026-01-01T00:00:00.000Z' },
      { id: 'cat-u1-food', name: 'Food', kind: 'spend', created_at: '2026-06-01T00:00:00.000Z' },
    ]
    try {
      const events = await consumeSSE(await POST(multipartReq(new Blob([WEBM]))))
      expect((events[3] as { payload: { category_id: string } }).payload.category_id).toBe('cat-u1-food')
      // …and the AI is offered each name once
      expect(parseMoneyEntry).toHaveBeenLastCalledWith(expect.objectContaining({ categories: [{ name: 'Food', kind: 'spend' }] }))
    } finally {
      categoryRows = DEFAULT_CATEGORIES
    }
  })

  it('routes log_task to task_agent', async () => {
    const { routeIntent } = await import('@/lib/agents/router')
    ;(routeIntent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ intent: 'log_task', confidence: 0.93 })

    const res = await POST(multipartReq(new Blob([WEBM])))
    const events = await consumeSSE(res)
    const payload = (events.find(e => e.step === 'payload') as { payload: { kind: string; title: string } }).payload
    expect(payload.kind).toBe('task')
    expect(payload.title).toBe('Call mom')
  })

  it('emits a query_money plan payload for a money question', async () => {
    const { routeIntent } = await import('@/lib/agents/router')
    ;(routeIntent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ intent: 'query_money', confidence: 0.93 })
    const res = await POST(multipartReq(new Blob([WEBM], { type: 'audio/webm' })))
    const events = await consumeSSE(res)
    expect(events.map(e => e.step)).toEqual(['transcribing', 'transcript', 'parsing', 'payload'])
    const payload = (events[3] as { payload: { kind: string; mode: string } }).payload
    expect(payload.kind).toBe('query_money')
    expect(payload.mode).toBe('total')
  })

  it('emits a query_task plan payload for a task question', async () => {
    const { routeIntent } = await import('@/lib/agents/router')
    ;(routeIntent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ intent: 'query_task', confidence: 0.9 })
    const res = await POST(multipartReq(new Blob([WEBM], { type: 'audio/webm' })))
    const events = await consumeSSE(res)
    const payload = (events[3] as { payload: { kind: string; status: string } }).payload
    expect(payload.kind).toBe('query_task')
    expect(payload.status).toBe('overdue')
  })

  it('emits a query_learning plan payload for a learning question', async () => {
    const { routeIntent } = await import('@/lib/agents/router')
    ;(routeIntent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ intent: 'query_learning', confidence: 0.9 })
    const res = await POST(multipartReq(new Blob([WEBM], { type: 'audio/webm' })))
    const events = await consumeSSE(res)
    const payload = (events[3] as { payload: { kind: string; search: string } }).payload
    expect(payload.kind).toBe('query_learning')
    expect(payload.search).toBe('test')
  })

  it('emits a query_notes plan payload for a notes question', async () => {
    const { routeIntent } = await import('@/lib/agents/router')
    ;(routeIntent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ intent: 'query_notes', confidence: 0.9 })
    const res = await POST(multipartReq(new Blob([WEBM], { type: 'audio/webm' })))
    const events = await consumeSSE(res)
    const payload = (events[3] as { payload: { kind: string; search: string } }).payload
    expect(payload.kind).toBe('query_notes')
    expect(payload.search).toBe('test')
  })

  it('returns 401 without session', async () => {
    const { getSession } = await import('@/lib/auth')
    ;(getSession as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null)
    const res = await POST(multipartReq(new Blob([WEBM])))
    expect(res.status).toBe(401)
  })

  it('emits error event when Whisper fails', async () => {
    const { groqWhisper } = await import('@/lib/agents/whisper')
    ;(groqWhisper as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('whisper boom'))

    const res = await POST(multipartReq(new Blob([WEBM])))
    const events = await consumeSSE(res)
    const errEvent = events.find(e => e.step === 'error') as { message: string } | undefined
    expect(errEvent).toBeDefined()
    expect(errEvent!.message).toMatch(/Couldn’t process that recording/)
    expect(errEvent!.message).not.toMatch(/whisper/i)   // internals stay in the server log
  })

  it('transcribe-only mode: emits transcribing + transcript and then closes (no parsing, no payload)', async () => {
    vi.clearAllMocks()
    const { routeIntent } = await import('@/lib/agents/router')
    const { parseMoneyEntry } = await import('@/lib/agents/money-agent')

    const fd = new FormData()
    fd.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'voice.webm')
    const req = new Request('http://x/api/voice?mode=transcribe', { method: 'POST', body: fd })

    const res = await POST(req)
    const events = await consumeSSE(res)

    expect(events.map(e => e.step)).toEqual(['transcribing', 'transcript'])
    expect((events[1] as { text: string }).text).toBe('spent 80 on chai')

    // Verify router and parse agents were NOT called
    expect(routeIntent).not.toHaveBeenCalled()
    expect(parseMoneyEntry).not.toHaveBeenCalled()
  })

  // Issue #13: transcribe-only mode closed the stream, then the `finally` closed it
  // again. If the client hadn't read the queued events yet, that second close threw
  // inside start(), which errored the stream and dropped them: the transcript never
  // arrived. A reader that's already waiting hides it, so wait before reading.
  it.each([
    ['transcribe-only', '?mode=transcribe', ['transcribing', 'transcript']],
    ['full flow', '', ['transcribing', 'transcript', 'parsing', 'payload']],
  ])('%s: closes the stream once, so a client that starts reading late still gets every event', async (_mode, query, steps) => {
    const fd = new FormData()
    fd.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'voice.webm')
    const res = await POST(new Request(`http://x/api/voice${query}`, { method: 'POST', body: fd }))
    await new Promise(r => setTimeout(r, 20))   // start() finishes with every event still queued
    const events = await consumeSSE(res)
    expect(events.map(e => e.step)).toEqual(steps)
  })

  it('full flow (no mode param): still streams through to payload event (regression)', async () => {
    vi.clearAllMocks()
    const { routeIntent } = await import('@/lib/agents/router')
    const { parseMoneyEntry } = await import('@/lib/agents/money-agent')

    const fd = new FormData()
    fd.append('audio', new Blob([WEBM], { type: 'audio/webm' }), 'voice.webm')
    const req = new Request('http://x/api/voice', { method: 'POST', body: fd })

    const res = await POST(req)
    const events = await consumeSSE(res)

    expect(events.map(e => e.step)).toEqual(['transcribing', 'transcript', 'parsing', 'payload'])
    expect((events[1] as { text: string }).text).toBe('spent 80 on chai')

    // Verify router and parse agents WERE called
    expect(routeIntent).toHaveBeenCalled()
    expect(parseMoneyEntry).toHaveBeenCalled()

    const payload = (events[3] as { payload: { kind: string; amount: number } }).payload
    expect(payload.kind).toBe('money')
    expect(payload.amount).toBe(8000)
  })
})
