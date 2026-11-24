import type { Op } from '@/types/ops'

/**
 * Server-side sanity checks for an op's payload before /api/sync stores it.
 * The op log is what every device syncs from, so a bad value written once
 * (amount "abc", a negative amount, currency "XYZ") would reach them all.
 *
 * Deliberately narrow: types, number ranges, enums and dates, the things that
 * break maths and parsing. Text lengths are left to the app (its UI and the
 * per-kind schemas in src/lib/op-schemas) so a legitimate edit is never
 * dropped because a server limit was stricter than the screen. Only fields
 * present in the payload are checked, so partial updates pass.
 */

// Far above any real note or journal entry (their fields have no length limit);
// this only stops a payload that would bloat every device.
export const OP_PAYLOAD_MAX_BYTES = 512 * 1024

type Rule =
  | { type: 'int'; min?: number; nullable?: boolean }
  | { type: 'enum'; values: readonly string[]; nullable?: boolean }
  | { type: 'currency' }
  | { type: 'date'; nullable?: boolean }
  | { type: 'strings' }
  | { type: 'text'; nullable?: boolean }

const int = (min?: number, nullable = false): Rule => ({ type: 'int', min, nullable })
const date = (nullable = false): Rule => ({ type: 'date', nullable })
// Any ISO-style 3-letter code, not just the app's picker list: an imported card
// alert from abroad can carry THB or CHF, and later edits send it back.
const CURRENCY: Rule = { type: 'currency' }
const DIRECTION: Rule = { type: 'enum', values: ['in', 'out'] }
const TAGS: Rule = { type: 'strings' }

const RULES: Partial<Record<Op['entity_kind'], Record<string, Rule>>> = {
  money: { amount: int(0), currency: CURRENCY, direction: DIRECTION, occurred_at: date(), tags: TAGS },
  recurring: {
    amount: int(0), currency: CURRENCY, direction: DIRECTION, interval_count: int(1),
    end_count: int(1, true), occurrences_so_far: int(0), anchor_at: date(), next_due_at: date(), end_until: date(true),
  },
  budget: { amount: int(0), currency: CURRENCY },
  account: { opening_balance: int(), currency: CURRENCY },   // a liability's opening balance is negative
  goal: { target_amount: int(0), saved_amount: int(0), currency: CURRENCY },
  transfer: { amount: int(0), currency: CURRENCY, occurred_at: date() },
  expense_share: { amount: int(0), settled_at: date(true) },
  task: { due_at: date(true), completed_at: date(true), nudge_muted_at: date(true), recur_interval: int(1, true), tags: TAGS },
  learning: { occurred_at: date(), tags: TAGS },
  note: { occurred_at: date(), tags: TAGS },
  journal: { occurred_at: date() },
  insight: { starts_at: date(), ends_at: date() },
  // match_merchants is JSON text that ingest parses: a non-string would break the projection.
  category: { sort_order: int(0), match_merchants: { type: 'text', nullable: true } },
  widget: { sort_order: int(0) },
}

function check(field: string, value: unknown, rule: Rule): string | null {
  if (value === null) {
    return 'nullable' in rule && rule.nullable ? null : `${field} must not be null`
  }
  switch (rule.type) {
    case 'int':
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) return `${field} must be a whole number`
      if (rule.min !== undefined && value < rule.min) return `${field} must be at least ${rule.min}`
      return null
    case 'enum':
      return typeof value === 'string' && rule.values.includes(value) ? null : `${field} is not one of the allowed values`
    case 'currency':
      return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value) ? null : `${field} must be a 3-letter currency code`
    case 'date':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? null : `${field} must be a date`
    case 'strings':
      return Array.isArray(value) && value.length <= 50 && value.every(t => typeof t === 'string') ? null : `${field} must be a list of text`
    case 'text':
      return typeof value === 'string' ? null : `${field} must be text`
  }
}

/** Why `op`'s payload can't be stored, or null when it's fine. Deletes carry no data and always pass. */
export function validateOpPayload(op: Op): string | null {
  if (op.op_type === 'delete') return null
  if (JSON.stringify(op.payload).length > OP_PAYLOAD_MAX_BYTES) return `payload too large (over ${OP_PAYLOAD_MAX_BYTES} bytes)`
  const rules = RULES[op.entity_kind]
  if (!rules) return null
  for (const [field, rule] of Object.entries(rules)) {
    if (!Object.hasOwn(op.payload, field)) continue
    const problem = check(field, op.payload[field], rule)
    if (problem) return problem
  }
  return null
}
