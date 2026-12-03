import type { CategoryRow, MoneyEntryRow } from '@/lib/dexie'
import type { ReviewItem } from '@/lib/review-queue'

/**
 * Suggesting a category for an imported entry from the owner's own history:
 * if the last few entries at the same merchant were all filed under one
 * category, "Needs you" offers that category for one-tap confirmation. Nothing
 * is filed without the owner confirming, and nothing is stored: the
 * suggestion is worked out from entries already filed.
 */

/** How many of the latest filed entries at a merchant are looked at; all of them must agree. */
export const SUGGEST_LOOKBACK = 3
/** Fewest filed entries at a merchant before anything is suggested (one could be a slip). */
export const SUGGEST_MIN = 2

/**
 * One merchant, however the alert spells it: "INDBAZAAR", "Ind Bazaar" and
 * "IND-BAZAAR" are the same shop. Different words stay different ("Swiggy" is
 * not "Swiggy Instamart"). '' when there is nothing to match on.
 */
export function merchantKey(merchant: string | null | undefined): string {
  return merchant ? merchant.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') : ''
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase()

/**
 * Builds a lookup from every money entry and ALL categories (archived and
 * deleted too, so an old filing still resolves to its name). The lookup
 * returns the active category to suggest for `entry`, or null when the
 * history is too short, disagrees, or the category is no longer in use.
 *
 * Categories are compared by name, not id: same-name copies (from sync or a
 * merge) count as one. The one suggested is the copy filed most recently if
 * it is still active, else the first active copy of that name and kind.
 */
export function categorySuggester(
  entries: MoneyEntryRow[],
  categories: CategoryRow[],
): (entry: MoneyEntryRow) => CategoryRow | null {
  const byId = new Map(categories.map(c => [c.id, c]))
  const active = categories
    .filter(c => !c.deleted_at && !c.is_archived)
    .sort((a, b) => a.sort_order - b.sort_order)

  // Filed history per merchant and direction, newest first.
  const history = new Map<string, MoneyEntryRow[]>()
  for (const e of entries) {
    if (e.deleted_at || !e.category_id || e.settles_person_id || e.pays_account_id) continue
    const key = merchantKey(e.merchant)
    if (!key) continue
    const k = `${e.direction}|${key}`
    const list = history.get(k)
    if (list) list.push(e)
    else history.set(k, [e])
  }
  for (const list of history.values()) list.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))

  return (entry) => {
    const key = merchantKey(entry.merchant)
    if (!key) return null
    const latest = (history.get(`${entry.direction}|${key}`) ?? [])
      .filter(e => e.id !== entry.id)
      .slice(0, SUGGEST_LOOKBACK)
    if (latest.length < SUGGEST_MIN) return null
    const filed = latest.map(e => byId.get(e.category_id!))
    if (filed.some(c => !c)) return null
    const name = nameKey(filed[0]!.name)
    if (filed.some(c => nameKey(c!.name) !== name)) return null
    const kind = entry.direction === 'in' ? 'income' : 'spend'
    const newest = filed[0]!
    if (!newest.deleted_at && !newest.is_archived && newest.kind === kind) return newest
    return active.find(c => c.kind === kind && nameKey(c.name) === name) ?? null
  }
}

/** One row of "Needs you": an entry on its own, or several at one merchant that share a suggestion. */
export type ReviewRow =
  | { kind: 'item'; item: ReviewItem; suggestion: CategoryRow | null }
  | { kind: 'group'; key: string; items: ReviewItem[]; suggestion: CategoryRow }

/**
 * Lays the queue out as rows. Entries that only need a category and have a
 * suggestion are grouped by merchant and suggestion, so five INDBAZAAR alerts
 * become one "File all 5 as Groceries" row, placed where its newest entry
 * was. `ownRow` keeps an entry out of any group (say, a credit that looks
 * like someone paying you back, which must be asked about on its own).
 * Groups named in `expanded` are laid out entry by entry instead.
 */
export function reviewRows(
  items: ReviewItem[],
  suggest: (entry: MoneyEntryRow) => CategoryRow | null,
  ownRow: (item: ReviewItem) => boolean = () => false,
  expanded: ReadonlySet<string> = new Set(),
): ReviewRow[] {
  const rows: ReviewRow[] = []
  const groups = new Map<string, Extract<ReviewRow, { kind: 'group' }>>()
  for (const item of items) {
    const suggestion = item.needsCategory ? suggest(item.entry) : null
    const groupable = !!suggestion && !item.cardLast4 && !ownRow(item)
    if (!groupable) { rows.push({ kind: 'item', item, suggestion }); continue }
    const key = `${item.entry.direction}|${merchantKey(item.entry.merchant)}|${suggestion.id}`
    const group = groups.get(key)
    if (group) { group.items.push(item); continue }
    const created = { kind: 'group' as const, key, items: [item], suggestion }
    groups.set(key, created)
    rows.push(created)
  }
  // A "group" of one, or one the owner opened up, is shown entry by entry.
  return rows.flatMap((r): ReviewRow[] =>
    r.kind === 'group' && (r.items.length === 1 || expanded.has(r.key))
      ? r.items.map(item => ({ kind: 'item', item, suggestion: r.suggestion }))
      : [r],
  )
}

/** The text on a group row's one-tap button: "File all 5 as Groceries". */
export function fileAllText(count: number, categoryName: string): string {
  return `File all ${count} as ${categoryName}`
}

/**
 * The button's accessible name. It starts with the visible text, so a voice-control
 * user can say what they see (WCAG 2.5.3), then names the merchant for screen readers.
 */
export function fileAllLabel(count: number, categoryName: string, merchant: string): string {
  return `${fileAllText(count, categoryName)}: the ${merchant} entries`
}
