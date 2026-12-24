import { describe, it, expect, beforeEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db, resetDb } from '@/lib/dexie'
import { enqueueVoice, drainVoiceQueue, nextParsedVoice, markVoiceShown, __resetDrainGuardForTests } from '@/lib/voice-queue'

describe('voice-queue', () => {
  beforeEach(async () => { await resetDb(); __resetDrainGuardForTests() })

  it('enqueue persists a blob with status=queued', async () => {
    await enqueueVoice(new Blob(['x'], { type: 'audio/webm' }))
    const items = await db.voice_queue.toArray()
    expect(items).toHaveLength(1)
    expect(items[0].status).toBe('queued')
  })

  it('drain calls the processor and marks done on success', async () => {
    await enqueueVoice(new Blob(['x']))
    const proc = vi.fn().mockResolvedValue({ ok: true })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    const items = await db.voice_queue.toArray()
    expect(items[0].status).toBe('done')
    expect(proc).toHaveBeenCalledTimes(1)
  })

  it('drain increments retry_count on failure and stops after maxRetries', async () => {
    await enqueueVoice(new Blob(['x']))
    const proc = vi.fn().mockRejectedValue(new Error('boom'))
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    expect(proc).toHaveBeenCalledTimes(3)
    const item = (await db.voice_queue.toArray())[0]
    expect(item.status).toBe('failed')
    expect(item.retry_count).toBe(3)
  })

  it('drain processes only queued items (skips done/failed)', async () => {
    await enqueueVoice(new Blob(['a']))
    await enqueueVoice(new Blob(['b']))
    const proc = vi.fn().mockResolvedValue({ ok: true })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    expect(proc).toHaveBeenCalledTimes(2)
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    expect(proc).toHaveBeenCalledTimes(2)
  })

  it('concurrent drain calls do not double-process items', async () => {
    await enqueueVoice(new Blob(['a']))
    const proc = vi.fn().mockResolvedValue({ ok: true })

    // Fire both drains without awaiting between them — the second one's guard
    // check happens synchronously before the first one's first await suspends.
    await Promise.all([
      drainVoiceQueue({ processBlob: proc, maxRetries: 3 }),
      drainVoiceQueue({ processBlob: proc, maxRetries: 3 }),
    ])

    expect(proc).toHaveBeenCalledTimes(1)
    const items = await db.voice_queue.toArray()
    expect(items[0].status).toBe('done')
  })

  it('keeps what a queued recording was read as until the app shows it (it used to be thrown away)', async () => {
    await enqueueVoice(new Blob(['spent 80 on chai']))
    const result = { intent: 'money', payload: { amount: 8000, currency: 'INR', direction: 'out' }, transcript: 'spent 80 on chai' }
    await drainVoiceQueue({ processBlob: vi.fn().mockResolvedValue({ ok: true, result }), maxRetries: 3 })
    const next = await nextParsedVoice()
    expect(next?.result).toEqual(result)
    await markVoiceShown(next!.id)
    expect(await nextParsedVoice()).toBeNull()
    expect(await db.voice_queue.count()).toBe(0)
  })

  it('hands back parsed recordings oldest first', async () => {
    const a = await enqueueVoice(new Blob(['a']))
    await db.voice_queue.update(a, { created_at: '2026-12-01T10:00:00.000Z' })
    const b = await enqueueVoice(new Blob(['b']))
    await db.voice_queue.update(b, { created_at: '2026-12-01T09:00:00.000Z' })
    let n = 0
    await drainVoiceQueue({ processBlob: async () => ({ ok: true, result: { payload: null, transcript: `t${++n}` } }), maxRetries: 3 })
    expect((await nextParsedVoice())?.id).toBe(b)
  })

  it('queues again an item left in flight when the tab closed', async () => {
    const id = await enqueueVoice(new Blob(['x']))
    await db.voice_queue.update(id, { status: 'transcribing' })
    const proc = vi.fn().mockResolvedValue({ ok: true })
    await drainVoiceQueue({ processBlob: proc, maxRetries: 3 })
    expect(proc).toHaveBeenCalledTimes(1)
    expect((await db.voice_queue.get(id))?.status).toBe('done')
  })
})

