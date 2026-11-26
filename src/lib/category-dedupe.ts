// Deterministic category identity + a pure dedupe planner.
//
// The seed historically minted a fresh random uuid per category on every device
// with an empty local Dexie, so multi-device accounts accumulated N duplicate
// sets (all synced via the op-log). Deterministic ids (`cat-{userId}-{slug}`)
// make seeding idempotent across devices, and `planCategoryDedupe` computes the
// collapse of existing duplicates onto one canonical id per name.

import { mergedRuleMerchants } from '@/lib/category-rules'

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** Stable per (user, category name). All devices produce the same id → no dupes. */
export function categoryId(userId: string, name: string): string {
  return `cat-${userId}-${slugify(name)}`
}

export type DedupeCat = {
  id: string
  name: string
  kind: 'spend' | 'income'
  icon: string | null
  sort_order: number
  /** "Always file" merchants (src/lib/category-rules.ts): carried onto the canonical id. */
  match_merchants?: string | null
}

export type DedupePlan = {
  /** Canonical categories that don't yet exist and must be created. */
  canonical: DedupeCat[]
  /** oldCategoryId → canonicalId, for every existing category not already canonical. */
  remap: Record<string, string>
  /** Existing category ids to tombstone (the non-canonical duplicates). */
  tombstones: string[]
  /** Canonical categories that already exist and take on a remapped copy's "always file" merchants. */
  ruleUpdates: { id: string; match_merchants: string }[]
}

/**
 * Collapse duplicate categories (by name) onto one canonical id per name.
 * Idempotent: an already-canonical category yields no changes, and neither does
 * a category whose name nothing else shares (a custom or renamed one).
 */
export function planCategoryDedupe(cats: DedupeCat[], userId: string): DedupePlan {
  const remap: Record<string, string> = {}
  const tombstones: string[] = []
  const existingIds = new Set(cats.map(c => c.id))
  const canonicalNeeded = new Map<string, DedupeCat>()
  // An existing canonical's rules as they grow while copies fold into it.
  const existing = new Map(cats.map(c => [c.id, c]))
  const ruleUpdates = new Map<string, string>()
  // How many live categories of the same kind share each canonical id. One
  // alone is not a duplicate: re-creating it under the canonical id would only
  // lose what the create doesn't carry (colour, archived) and rewrite every
  // entry filed there. A spend and an income category of the same name are not
  // duplicates either.
  const sameKey = (c: DedupeCat) => `${c.kind}:${categoryId(userId, c.name)}`
  const sharing = new Map<string, number>()
  for (const c of cats) sharing.set(sameKey(c), (sharing.get(sameKey(c)) ?? 0) + 1)

  for (const c of cats) {
    const canonId = categoryId(userId, c.name)
    if (c.id === canonId) continue // already canonical — leave it
    if (sharing.get(sameKey(c)) === 1) continue // nothing to collapse it with — leave it
    // The canonical id is held (or claimed) by a category of the other kind: leave this one.
    const owner = existing.get(canonId) ?? canonicalNeeded.get(canonId)
    if (owner && owner.kind !== c.kind) continue
    remap[c.id] = canonId
    tombstones.push(c.id)
    // Create the canonical only if it doesn't already exist and isn't already queued.
    if (!existingIds.has(canonId) && !canonicalNeeded.has(canonId)) {
      canonicalNeeded.set(canonId, { id: canonId, name: c.name, kind: c.kind, icon: c.icon, sort_order: c.sort_order, match_merchants: c.match_merchants ?? null })
      continue
    }
    // The canonical is there (or queued): it takes on this copy's rules too, so none are lost.
    const queued = canonicalNeeded.get(canonId)
    const target = queued ?? existing.get(canonId)!
    const current = queued ? queued.match_merchants ?? null : ruleUpdates.get(canonId) ?? target.match_merchants ?? null
    const merged = mergedRuleMerchants(c, { ...target, match_merchants: current })
    if (!merged) continue
    if (queued) queued.match_merchants = merged
    else ruleUpdates.set(canonId, merged)
  }

  return {
    canonical: [...canonicalNeeded.values()],
    remap,
    tombstones,
    ruleUpdates: [...ruleUpdates].map(([id, match_merchants]) => ({ id, match_merchants })),
  }
}
