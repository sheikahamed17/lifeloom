/**
 * One payment, two records: a bank alert and the entry a recurring rule makes
 * for the same money (an EMI, rent, a subscription). Whichever arrives second
 * fills in the first instead of adding a duplicate:
 *
 * - an alert that matches a rule's entry fills in the alert's details (its text,
 *   and merchant/account/category where empty) on that entry (`fillFromAlert`);
 * - a rule coming due that matches an alert already imported links itself to
 *   that entry and files it (`fillFromRule`), instead of creating its own.
 *
 * A match is the same direction, currency and amount, within `TWIN_DAYS` of each
 * other, on the same account (or one of them has none). Pure: callers fetch the
 * candidates and write the update op.
 */

export const TWIN_DAYS = 3
const DAY_MS = 24 * 3600 * 1000

export type TwinLike = {
  id: string
  amount: number
  currency: string
  direction: 'in' | 'out'
  occurred_at: string
  account_id?: string | null
  deleted_at?: string | null
}

/** The candidate closest in time that is the same money as `target`, or null. */
export function pickTwin<T extends TwinLike>(candidates: T[], target: Omit<TwinLike, 'id'>, days = TWIN_DAYS): T | null {
  const at = Date.parse(target.occurred_at)
  let best: T | null = null
  let bestGap = Infinity
  for (const c of candidates) {
    if (c.deleted_at || c.direction !== target.direction || c.currency !== target.currency || c.amount !== target.amount) continue
    if (c.account_id && target.account_id && c.account_id !== target.account_id) continue
    const gap = Math.abs(Date.parse(c.occurred_at) - at)
    if (gap > days * DAY_MS || gap >= bestGap) continue
    best = c
    bestGap = gap
  }
  return best
}

/** The window to fetch candidates in: `TWIN_DAYS` either side of `iso`. */
export function twinWindow(iso: string, days = TWIN_DAYS): { from: string; to: string } {
  const t = Date.parse(iso)
  return { from: new Date(t - days * DAY_MS).toISOString(), to: new Date(t + days * DAY_MS).toISOString() }
}

/**
 * The update for a rule's entry when its bank alert arrives: the alert's text, and
 * its merchant, account and category where the entry has none. The date stays the
 * rule's: an alert's is when it arrived, which can lag behind the payment.
 */
export function fillFromAlert(
  scheduled: { account_id?: string | null; merchant?: string | null; category_id?: string | null },
  alert: { raw_input: string; merchant?: string | null; account_id?: string | null; category_id?: string | null },
): Record<string, unknown> {
  const out: Record<string, unknown> = { raw_input: alert.raw_input }
  if (alert.merchant && !scheduled.merchant) out.merchant = alert.merchant
  if (alert.account_id && !scheduled.account_id) out.account_id = alert.account_id
  if (alert.category_id && !scheduled.category_id) out.category_id = alert.category_id
  return out
}

/** The update for an imported entry when the rule for the same payment comes due: link it and file it, filling only gaps. */
export function fillFromRule(
  imported: { category_id?: string | null; account_id?: string | null; repays_loan_id?: string | null; description?: string | null },
  rule: { id: string; category_id?: string | null; account_id?: string | null; repays_loan_id?: string | null; description?: string | null },
): Record<string, unknown> {
  const out: Record<string, unknown> = { recurring_rule_id: rule.id }
  if (rule.category_id && !imported.category_id) out.category_id = rule.category_id
  if (rule.account_id && !imported.account_id) out.account_id = rule.account_id
  if (rule.repays_loan_id && !imported.repays_loan_id) out.repays_loan_id = rule.repays_loan_id
  if (rule.description && !imported.description) out.description = rule.description
  return out
}
