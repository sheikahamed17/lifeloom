// Deterministic category identity + a pure dedupe planner.
//
// The seed historically minted a fresh random uuid per category on every device
// with an empty local Dexie, so multi-device accounts accumulated N duplicate
// sets (all synced via the op-log). Deterministic ids (`cat-{userId}-{slug}`)
// make seeding idempotent across devices, and `planCategoryDedupe` computes the
// collapse of the old seed's duplicates (copies of one default) into one.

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
  color?: string | null
  is_archived?: number | null
  /** "Always file" merchants (src/lib/category-rules.ts): carried onto the surviving copy. */
  match_merchants?: string | null
}

/** A default category as the seed writes it (src/lib/seed-categories.ts). */
export type DefaultCat = { name: string; kind: 'spend' | 'income' }

export type DedupePlan = {
  /** Canonical categories that don't yet exist and must be created. */
  canonical: DedupeCat[]
  /** copyId → the id its entries move to, for every copy folded away. */
  remap: Record<string, string>
  /** Existing category ids to tombstone (the copies folded away). */
  tombstones: string[]
  /** Surviving categories that already exist and take on the copies' "always file" merchants. */
  ruleUpdates: { id: string; match_merchants: string }[]
}

/**
 * Collapse the old seed's duplicates: two or more live copies of one default
 * category (exactly its name and kind) fold into one.
 *
 * Only those. A category you added, a renamed default, names that differ only
 * in case or punctuation, and a spend and an income category of the same name
 * are left alone, because this runs again on every new device (its done-flag is
 * per device) and a merge you didn't ask for would be repeated each time.
 *
 * The copies fold onto `cat-{user}-{slug}`: the copy already there, or a new
 * category created with the copies' colour, icon and rules (archived only if
 * every copy is). If that id is taken by something else (a default you renamed),
 * they fold onto the copy with the smallest id instead, so the renamed category
 * never takes them in. Idempotent: an already-collapsed account yields nothing.
 */
export function planCategoryDedupe(cats: DedupeCat[], userId: string, defaults: readonly DefaultCat[]): DedupePlan {
  const remap: Record<string, string> = {}
  const tombstones: string[] = []
  const canonical: DedupeCat[] = []
  const ruleUpdates: { id: string; match_merchants: string }[] = []
  const live = new Map(cats.map(c => [c.id, c]))
  const isDefault = new Set(defaults.map(d => `${d.kind}:${d.name}`))

  const groups = new Map<string, DedupeCat[]>()
  for (const c of cats) {
    const key = `${c.kind}:${c.name}`
    if (isDefault.has(key)) groups.set(key, [...(groups.get(key) ?? []), c])
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue
    const canonId = categoryId(userId, group[0].name)
    const holder = live.get(canonId)
    let target: DedupeCat
    let created = false
    if (holder && group.includes(holder)) target = holder
    else if (holder) target = [...group].sort((a, b) => (a.id < b.id ? -1 : 1))[0]
    else {
      target = {
        id: canonId,
        name: group[0].name,
        kind: group[0].kind,
        icon: group.find(c => c.icon)?.icon ?? null,
        sort_order: group[0].sort_order,
        color: group.find(c => c.color)?.color ?? null,
        is_archived: group.every(c => c.is_archived === 1) ? 1 : 0,
        match_merchants: null,
      }
      created = true
    }

    let rules = target.match_merchants ?? null
    for (const c of group) {
      if (c.id === target.id) continue
      remap[c.id] = target.id
      tombstones.push(c.id)
      rules = mergedRuleMerchants(c, { ...target, match_merchants: rules }) ?? rules
    }
    if (created) canonical.push({ ...target, match_merchants: rules })
    else if (rules !== (target.match_merchants ?? null) && rules) ruleUpdates.push({ id: target.id, match_merchants: rules })
  }

  return { canonical, remap, tombstones, ruleUpdates }
}
