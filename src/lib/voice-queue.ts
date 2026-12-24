import { db } from '@/lib/dexie'

export async function enqueueVoice(blob: Blob): Promise<string> {
  const id = crypto.randomUUID()
  await db.voice_queue.put({
    id, blob,
    created_at: new Date().toISOString(),
    retry_count: 0,
    status: 'queued',
  } as never)
  return id
}

export type VoiceResult = { intent?: string; payload: unknown; transcript: string }

type DrainArgs = {
  // `result` is what /api/voice read from the recording. /api/voice saves
  // nothing itself, so the drain keeps it ('parsed') until the app shows it.
  processBlob: (blob: Blob) => Promise<{ ok: boolean; result?: VoiceResult }>
  maxRetries: number
}

// In-process guard against concurrent drains. The `online` event + first-mount
// effect can both fire `drainVoiceQueue()` overlapping; without this guard,
// both reads see the same `queued` items before either marks them
// `transcribing`, double-processing the blob (wasted Groq call + duplicate
// chip render). Cross-tab races are not handled here — a Phase 2 concern.
let isDraining = false

export function __resetDrainGuardForTests() { isDraining = false }

export async function drainVoiceQueue({ processBlob, maxRetries }: DrainArgs): Promise<void> {
  if (isDraining) return
  isDraining = true
  try {
    // An item left 'transcribing' was in flight when the tab closed. The drain
    // runs under a Web Lock (one tab at a time) and this guard, so nothing else
    // is working on it now: queue it again instead of leaving it there forever.
    await db.voice_queue.where('status').equals('transcribing').modify({ status: 'queued' })
    const items = await db.voice_queue.where('status').equals('queued').toArray()
    for (const item of items) {
      await db.voice_queue.update(item.id, { status: 'transcribing' })
      try {
        const { result } = await processBlob(item.blob)
        await db.voice_queue.update(item.id, result ? { status: 'parsed', result } : { status: 'done' })
      } catch (err) {
        const nextCount = item.retry_count + 1
        const failed = nextCount >= maxRetries
        await db.voice_queue.update(item.id, {
          status: failed ? 'failed' : 'queued',
          retry_count: nextCount,
        })
        console.warn('voice-queue: process failed', err)
      }
    }
  } finally {
    isDraining = false
  }
}

/** The oldest recording read back in the background and not shown yet. */
export async function nextParsedVoice(): Promise<{ id: string; result: VoiceResult } | null> {
  const parsed = await db.voice_queue.where('status').equals('parsed').sortBy('created_at')
  const item = parsed.find(p => p.result)
  return item?.result ? { id: item.id, result: item.result } : null
}

/** The recording has been shown: drop it, blob and all. */
export async function markVoiceShown(id: string): Promise<void> {
  await db.voice_queue.delete(id)
}

