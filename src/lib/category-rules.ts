import { merchantKey } from '@/lib/category-suggest'

/**
 * "Always file INDBAZAAR under Groceries": a rule the owner turns on from Needs
 * you. It is stored on the category itself (`categories.match_merchants`, a JSON
 * array of merchant names as the alerts spell them), like an account's card
 * digits or a person's bank names, so it syncs as an ordinary category field.
 * The ingest endpoint files a new alert from that merchant at once; the owner
 * sees and removes rules in Settings → Categories.
 *
 * Merchants are compared by `merchantKey`, so "IND BAZAAR" and "INDBAZAAR" are one.
 */

export const MAX_RULE_MERCHANTS = 20
const MAX_RULE_MERCHANT_LENGTH = 40   // 20 x 40 + JSON quoting stays under the 1000-char schema limit

export type RuleCategory = {
  id: string
  name: string
  kind: 'spend' | 'income'
  sort_order: number
  is_archived?: number | null
  deleted_at?: string | null
  match_merchants?: string | null
}

/** The merchants stored on a category, tolerating an empty or damaged value. */
export function ruleMerchants(stored: string | null | undefined): string[] {
  if (!stored) return []
  try {
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string' && merchantKey(m) !== '') : []
  } catch {
    return []
  }
}

/** `stored` with `merchant` added (newest last, at most 20 kept), or null when it's blank or already there. */
export function withRuleMerchant(stored: string | null | undefined, merchant: string): string | null {
  const key = merchantKey(merchant)
  if (!key) return null
  const list = ruleMerchants(stored)
  if (list.some(m => merchantKey(m) === key)) return null
  return JSON.stringify([...list, merchant.trim().slice(0, MAX_RULE_MERCHANT_LENGTH)].slice(-MAX_RULE_MERCHANTS))
}

/** `stored` without `merchant` (null when nothing is left), or undefined when it wasn't there. */
export function withoutRuleMerchant(stored: string | null | undefined, merchant: string): string | null | undefined {
  const key = merchantKey(merchant)
  const list = ruleMerchants(stored)
  const kept = list.filter(m => merchantKey(m) !== key)
  if (kept.length === list.length) return undefined
  return kept.length ? JSON.stringify(kept) : null
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase()
const kindFor = (direction: 'in' | 'out') => (direction === 'in' ? 'income' : 'spend')

/**
 * The category a rule files `merchant` under, or null. Only active categories
 * of the entry's kind count (money in → income). Same-name copies are one
 * category (the first by sort order is used); two differently named categories
 * claiming the merchant is a tie, and nothing is filed.
 */
export function ruleCategory<C extends RuleCategory>(
  merchant: string | null | undefined,
  direction: 'in' | 'out',
  categories: C[],
): C | null {
  const key = merchantKey(merchant)
  if (!key) return null
  const kind = kindFor(direction)
  const claims = categories
    .filter(c => !c.deleted_at && !c.is_archived && c.kind === kind)
    .filter(c => ruleMerchants(c.match_merchants).some(m => merchantKey(m) === key))
    .sort((a, b) => a.sort_order - b.sort_order)
  if (claims.length === 0) return null
  const name = nameKey(claims[0].name)
  return claims.every(c => nameKey(c.name) === name) ? claims[0] : null
}

/** One category's rules changing: `before` is kept so an undo can put it back. */
export type RuleChange = { id: string; before: string | null; after: string | null }

/**
 * The category updates that make `merchant` file under `target`: added to
 * `target`, and taken off any other category of the same kind (archived ones
 * too) so the merchant has exactly one rule. Empty when it's already so.
 */
export function planAlwaysFile(merchant: string, target: RuleCategory, categories: RuleCategory[]): RuleChange[] {
  const changes: RuleChange[] = []
  const added = withRuleMerchant(target.match_merchants, merchant)
  if (added) changes.push({ id: target.id, before: target.match_merchants ?? null, after: added })
  for (const c of categories) {
    if (c.id === target.id || c.deleted_at || c.kind !== target.kind) continue
    const removed = withoutRuleMerchant(c.match_merchants, merchant)
    if (removed !== undefined) changes.push({ id: c.id, before: c.match_merchants ?? null, after: removed })
  }
  return changes
}

/**
 * Merging `source` into `target` (Settings → Categories): the source's rules
 * move to the target. Returns the target's new value, or null when nothing changes.
 */
export function mergedRuleMerchants(source: RuleCategory, target: RuleCategory): string | null {
  let stored = target.match_merchants ?? null
  let changed = false
  for (const m of ruleMerchants(source.match_merchants)) {
    const next = withRuleMerchant(stored, m)
    if (next) { stored = next; changed = true }
  }
  return changed ? stored : null
}
