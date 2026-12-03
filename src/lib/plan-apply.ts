import type { MoneyEntryRow } from '@/lib/dexie'
import { isLeftOutOfSpend } from '@/lib/shares'
import { normaliseTag, type PlanChange, type PlanCreate } from '@/lib/assistant-plan'

/**
 * Writing a previewed plan safely. The preview was worked out from a snapshot,
 * and an update op un-deletes a row (op-log LWW), so each change is checked
 * against the entry as it is NOW, the same rule `account-autotag.ts` follows:
 * a row that is gone, deleted, now a repayment, or changed since the preview is
 * skipped rather than overwritten or brought back.
 */

const sameList = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The payload to write for `change` on `row` now, and the change as actually made; null to skip. */
export function nextWrite(change: PlanChange, row: MoneyEntryRow | undefined): { payload: Record<string, unknown>; applied: PlanChange } | null {
  if (!row || row.deleted_at || isLeftOutOfSpend(row)) return null
  if (change.field === 'tags') {
    const before = (change.from as string[] | null) ?? []
    const added = ((change.to as string[] | null) ?? []).filter(t => !before.includes(t))
    const current = row.tags ?? []
    const have = new Set(current.map(normaliseTag))
    const missing = added.filter(t => !have.has(normaliseTag(t)))
    if (missing.length === 0) return null
    const next = [...current, ...missing]
    return { payload: { tags: next }, applied: { ...change, from: current, to: next } }
  }
  if (!sameList(row[change.field], change.from)) return null
  return { payload: { [change.field]: change.to }, applied: change }
}

/** The payload that undoes `applied` on `row` now; null when the row was deleted or changed again since. */
export function undoWrite(applied: PlanChange, row: MoneyEntryRow | undefined): Record<string, unknown> | null {
  if (!row || row.deleted_at) return null
  if (applied.field === 'tags') {
    const before = new Set(((applied.from as string[] | null) ?? []).map(normaliseTag))
    const added = new Set(((applied.to as string[] | null) ?? []).map(normaliseTag).filter(t => !before.has(t)))
    const current = row.tags ?? []
    const next = current.filter(t => !added.has(normaliseTag(t)))
    return next.length === current.length ? null : { tags: next }
  }
  if (!sameList(row[applied.field], applied.to)) return null
  return { [applied.field]: applied.from }
}

export type LiveShare = { person_id: string; amount: number; deleted_at?: string | null }

/**
 * Whether a record the plan creates can still be written. A share needs its
 * spend to be live, a spend (not money in or a repayment), with room left for
 * it, and the person not already owing on it (another device may have shared
 * it since the preview). Tasks and notes have nothing to check.
 */
export function canCreate(
  create: PlanCreate,
  entry: MoneyEntryRow | undefined,
  sharesOnEntry: LiveShare[],
  person: { deleted_at?: string | null } | undefined,
): boolean {
  if (create.kind !== 'expense_share') return true
  if (!person || person.deleted_at) return false
  if (!entry || entry.deleted_at || isLeftOutOfSpend(entry) || entry.direction !== 'out') return false
  const live = sharesOnEntry.filter(sh => !sh.deleted_at)
  if (live.some(sh => sh.person_id === create.payload.person_id)) return false
  return live.reduce((t, sh) => t + sh.amount, 0) + create.payload.amount <= entry.amount
}

/**
 * Whether Undo may remove a record the plan created: it still exists and
 * nobody has touched it since. A create op stamps every field with one HLC, so
 * any later edit (a task ticked off, a note rewritten, a share marked paid)
 * leaves a newer one, and the record is kept.
 */
export function canUndoCreate(
  create: PlanCreate,
  current: { deleted_at?: string | null; settled_at?: string | null; field_hlcs?: Record<string, string> } | undefined,
): boolean {
  if (!current || current.deleted_at) return false
  if (create.kind === 'expense_share' && current.settled_at) return false
  return new Set(Object.values(current.field_hlcs ?? {})).size <= 1
}
