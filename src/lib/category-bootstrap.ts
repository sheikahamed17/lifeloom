import { pushPullOnce } from '@/lib/sync-client'
import { seedDefaultCategoriesIfEmpty } from '@/lib/seed-categories'
import { runCategoryDedupeOnce } from '@/lib/dedupe-categories-migration'

type Sync = (input: { userId: string }) => Promise<unknown>

// One bootstrap at a time: a retry, an `online` event and a remount can overlap,
// and two runs would both see an empty table and seed it twice.
let inFlight: Promise<void> | null = null

/**
 * Categories on app start: sync, then seed the defaults only if the account has
 * none, then the one-time duplicate cleanup.
 *
 * The first sync must come before the seed. The seed's creates carry this
 * moment's clock, so on a new device they used to beat the account's older
 * edits from other devices: a renamed default got its old name back and a
 * deleted one came back, on every device. The first pull carries the whole
 * op-log, so after it an empty local table really means a new account (deleted
 * categories stay as tombstones, so they still count).
 *
 * If that first sync fails (offline), nothing is seeded or cleaned up and the
 * sync error is thrown; `keepBootstrapping` tries again.
 */
export function bootstrapCategories({ userId, sync = pushPullOnce }: { userId: string; sync?: Sync }): Promise<void> {
  inFlight ??= run(userId, sync).finally(() => { inFlight = null })
  return inFlight
}

async function run(userId: string, sync: Sync): Promise<void> {
  await sync({ userId })
  if (await seedDefaultCategoriesIfEmpty({ userId }) > 0) await sync({ userId }).catch(console.error)
  const r = await runCategoryDedupeOnce({ userId })
  if (r.ran && r.tombstoned > 0) await sync({ userId }).catch(console.error)
}

/** Waits between attempts after a failed first sync; the last one repeats. */
export const BOOTSTRAP_RETRY_MS = [5_000, 15_000, 30_000, 60_000]

/**
 * Runs `bootstrapCategories` until it succeeds: again after each wait in
 * `BOOTSTRAP_RETRY_MS`, and at once when the browser comes back online, so a
 * new account whose first sync fails still gets its categories without a
 * reload. Returns a function that stops it.
 */
export function keepBootstrapping({ userId, sync, retryMs = BOOTSTRAP_RETRY_MS }: { userId: string; sync?: Sync; retryMs?: number[] }): () => void {
  let stopped = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    globalThis.removeEventListener?.('online', tryNow)
  }
  function tryNow() {
    if (stopped) return
    clearTimeout(timer)
    bootstrapCategories({ userId, sync }).then(stop, err => {
      if (stopped) return
      console.warn('Categories wait for the first sync; trying again', err)
      timer = setTimeout(tryNow, retryMs[Math.min(attempt++, retryMs.length - 1)])
    })
  }
  globalThis.addEventListener?.('online', tryNow)
  tryNow()
  return stop
}
