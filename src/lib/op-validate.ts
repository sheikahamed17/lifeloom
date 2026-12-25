import type { Op } from '@/types/ops'
import { RESERVED_PAYLOAD_KEYS, KEEP_DELETED } from '@/lib/op-log'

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

// No entity nests deeper than a list inside a field; 32 leaves room and stops a
// payload nested thousands deep (it was stored and sent to every device).
export const OP_PAYLOAD_MAX_DEPTH = 32

// The client's own limit for "always file" merchants (src/lib/category-rules.ts
// keeps 20 × 40 characters under it). The server parses this field during
// ingest, so here, unlike other text, the length is checked.
export const MATCH_MERCHANTS_MAX_LENGTH = 1000

type Rule =
  | { type: 'int'; min?: number; nullable?: boolean }
  | { type: 'enum'; values: readonly string[]; nullable?: boolean }
  | { type: 'currency' }
  | { type: 'date'; nullable?: boolean }
  | { type: 'strings' }
  | { type: 'text'; nullable?: boolean; max?: number }

const int = (min?: number, nullable = false): Rule => ({ type: 'int', min, nullable })
const date = (nullable = false): Rule => ({ type: 'date', nullable })
// Any ISO-style 3-letter code, not just the app's picker list: an imported card
// alert from abroad can carry THB or CHF, and later edits send it back.
const CURRENCY: Rule = { type: 'currency' }
const DIRECTION: Rule = { type: 'enum', values: ['in', 'out'] }
const TAGS: Rule = { type: 'strings' }
// An id of another record (an account): text, or null to clear it.
const ID_TEXT: Rule = { type: 'text', nullable: true, max: 200 }

const RULES: Partial<Record<Op['entity_kind'], Record<string, Rule>>> = {
  money: { amount: int(0), currency: CURRENCY, direction: DIRECTION, occurred_at: date(), tags: TAGS, pays_account_id: ID_TEXT, repays_loan_id: ID_TEXT },
  recurring: {
    amount: int(0), currency: CURRENCY, direction: DIRECTION, interval_count: int(1),
    end_count: int(1, true), occurrences_so_far: int(0), anchor_at: date(), next_due_at: date(), end_until: date(true),
    end_condition_kind: { type: 'enum', values: ['never', 'until', 'count'] },
    account_id: ID_TEXT, repays_loan_id: ID_TEXT, limit_hold: int(0, true),
    period: { type: 'enum', values: ['daily', 'weekly', 'monthly', 'yearly'] },
  },
  budget: { amount: int(0), currency: CURRENCY },
  account: { opening_balance: int(), currency: CURRENCY, type: { type: 'enum', values: ['asset', 'liability'] }, liability_kind: { type: 'enum', values: ['card', 'loan'], nullable: true }, credit_limit: int(0, true), limit_shared_with: ID_TEXT },   // a liability's opening balance is what was owed (positive)
  goal: { target_amount: int(0), saved_amount: int(0), currency: CURRENCY },
  transfer: { amount: int(0), currency: CURRENCY, occurred_at: date() },
  expense_share: { amount: int(0), settled_at: date(true) },
  task: { due_at: date(true), completed_at: date(true), nudge_muted_at: date(true), recur_interval: int(1, true), tags: TAGS },
  learning: { occurred_at: date(), tags: TAGS },
  note: { occurred_at: date(), tags: TAGS },
  journal: { occurred_at: date() },
  insight: { starts_at: date(), ends_at: date() },
  // match_merchants is JSON text that ingest parses: a non-string would break the projection.
  category: { sort_order: int(0), match_merchants: { type: 'text', nullable: true, max: MATCH_MERCHANTS_MAX_LENGTH } },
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
      if (typeof value !== 'string') return `${field} must be text`
      return rule.max !== undefined && value.length > rule.max ? `${field} is longer than ${rule.max} characters` : null
  }
}

/** True when `value` nests objects/arrays deeper than `max`. Iterative, so a hostile depth can't overflow the stack. */
function nestsDeeperThan(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 1]]
  while (stack.length) {
    const [v, depth] = stack.pop()!
    if (v === null || typeof v !== 'object') continue
    if (depth > max) return true
    for (const child of Object.values(v)) stack.push([child, depth + 1])
  }
  return false
}

/**
 * Why `op`'s payload can't be stored, or null when it's fine. Every op is
 * checked for depth, size and reserved keys; deletes carry no data, so the
 * per-field rules skip them.
 */
export function validateOpPayload(op: Op): string | null {
  if (nestsDeeperThan(op.payload, OP_PAYLOAD_MAX_DEPTH)) return `payload nests deeper than ${OP_PAYLOAD_MAX_DEPTH} levels`
  if (JSON.stringify(op.payload).length > OP_PAYLOAD_MAX_BYTES) return `payload too large (over ${OP_PAYLOAD_MAX_BYTES} bytes)`
  const reserved = Object.keys(op.payload).find(k => RESERVED_PAYLOAD_KEYS.has(k))
  if (reserved) return `${reserved} is set by the server and can't be in a payload`
  if (Object.hasOwn(op.payload, KEEP_DELETED) && (op.op_type !== 'update' || op.payload[KEEP_DELETED] !== true)) return `${KEEP_DELETED} must be true, and only on an update`
  if (op.op_type === 'delete') return null
  const rules = RULES[op.entity_kind]
  if (!rules) return null
  for (const [field, rule] of Object.entries(rules)) {
    if (!Object.hasOwn(op.payload, field)) continue
    const problem = check(field, op.payload[field], rule)
    if (problem) return problem
  }
  return null
}
