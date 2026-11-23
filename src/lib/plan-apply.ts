import type { MoneyEntryRow } from '@/lib/dexie'
import { isRepayment } from '@/lib/shares'
import { normaliseTag, type PlanChange } from '@/lib/assistant-plan'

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
  if (!row || row.deleted_at || isRepayment(row)) return null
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
