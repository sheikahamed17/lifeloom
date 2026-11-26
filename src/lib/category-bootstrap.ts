import { pushPullOnce } from '@/lib/sync-client'
import { seedDefaultCategoriesIfEmpty } from '@/lib/seed-categories'
import { runCategoryDedupeOnce } from '@/lib/dedupe-categories-migration'

type Sync = (input: { userId: string }) => Promise<unknown>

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
 * If that first sync fails (offline), nothing is seeded or cleaned up; the next
 * start tries again. Throws the sync error for the caller to log.
 */
export async function bootstrapCategories({ userId, sync = pushPullOnce }: { userId: string; sync?: Sync }): Promise<void> {
  await sync({ userId })
  if (await seedDefaultCategoriesIfEmpty({ userId }) > 0) await sync({ userId }).catch(console.error)
  const r = await runCategoryDedupeOnce({ userId })
  if (r.ran && r.tombstoned > 0) await sync({ userId }).catch(console.error)
}
