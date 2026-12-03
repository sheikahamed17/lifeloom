import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { createDb } from '@/lib/db'
import { isAuthorizedCron } from '@/lib/cron-auth'
import { advanceDueRule, type RecurringRule } from '@/lib/recurring'
import { serverHlcFor } from '@/lib/server-hlc'
import type { Op } from '@/types/ops'
import { applyOp } from '@/lib/op-log'
import { materializeRow } from '@/lib/materialize'
import { buildRecurOp } from '@/lib/recur-emit'
import { fillFromRule, pickTwin, twinWindow, type TwinLike } from '@/lib/recur-twin'

export const dynamic = 'force-dynamic'

const CRON_SAFETY_CAP = 100
const RUN_BATCH_SIZE = 1000

export async function POST(req: Request) {
  const { env } = getCloudflareContext()
  const cfEnv = env as { CRON_SECRET?: string; DB: D1Database }

  if (!isAuthorizedCron(req, cfEnv)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const db = createDb(cfEnv.DB)

  const now = new Date().toISOString()
  const dueRules = await db
    .selectFrom('recurring_rules')
    .where('next_due_at', '<=', now)
    .where('is_active', '=', 1)
    .where('deleted_at', 'is', null)
    .selectAll()
    .limit(RUN_BATCH_SIZE)
    .execute()

  let processed = 0
  for (const row of dueRules) {
    const rule = rowToRule(row)
    const pass = advanceDueRule(rule, new Date().toISOString(), CRON_SAFETY_CAP)
    for (const due of pass.dues) {
      await emitEntry(db, { ...rule, next_due_at: due }, row.user_id)
      processed++
    }
    await recordProgress(db, rule, pass, row.user_id)
  }

  return NextResponse.json({ processed })
}

/**
 * Write the rule's new progress as a `recurring` update op, not a bare table
 * update: devices only learn about changes through the op log, so without it
 * every device kept the rule's create-time next date, count and on/off state.
 * Stamped with the time it is written, so devices that synced since the due
 * date still pull it. The id is stable per state, so a re-run adds nothing.
 */
async function recordProgress(
  db: ReturnType<typeof createDb>,
  rule: RecurringRule,
  pass: { next_due_at: string; occurrences_so_far: number; is_active: 0 | 1 },
  userId: string,
) {
  if (pass.next_due_at === rule.next_due_at && pass.occurrences_so_far === rule.occurrences_so_far && pass.is_active === rule.is_active) return
  const op: Op = {
    id: `recur-adv-${rule.id}-${pass.occurrences_so_far}-${pass.next_due_at}-${pass.is_active}`,
    hlc: serverHlcFor(new Date().toISOString()),
    device_id: 'cron',
    user_id: userId,
    entity_kind: 'recurring',
    entity_id: rule.id,
    op_type: 'update',
    schema_version: 1,
    payload: { next_due_at: pass.next_due_at, occurrences_so_far: pass.occurrences_so_far, is_active: pass.is_active },
  }
  await insertOp(db, op, userId)
  await materializeRow(db, op, userId)
}

/** An imported (email/SMS) entry, not yet linked to a rule, that is this due payment. Best-effort: null on any failure. */
async function importedTwin(
  db: ReturnType<typeof createDb>,
  userId: string,
  due: string,
  tpl: { amount: number; currency: string; direction: string; account_id: string | null },
) {
  try {
    const win = twinWindow(due)
    const candidates = await db.selectFrom('money_entries')
      .where('user_id', '=', userId).where('deleted_at', 'is', null)
      .where('source', 'in', ['email', 'sms']).where('recurring_rule_id', 'is', null)
      .where('settles_person_id', 'is', null).where('pays_account_id', 'is', null).where('split_group_id', 'is', null)
      .where('direction', '=', tpl.direction as 'in' | 'out').where('amount', '=', tpl.amount).where('currency', '=', tpl.currency)
      .where('occurred_at', '>=', win.from).where('occurred_at', '<=', win.to)
      .select(['id', 'amount', 'currency', 'direction', 'occurred_at', 'account_id', 'category_id', 'repays_loan_id', 'description', 'deleted_at'])
      .execute()
    return pickTwin(candidates as unknown as (TwinLike & { category_id: string | null; repays_loan_id: string | null; description: string | null })[],
      { amount: tpl.amount, currency: tpl.currency, direction: tpl.direction as 'in' | 'out', occurred_at: due, account_id: tpl.account_id })
  } catch (err) {
    console.warn('recur twin check skipped', err)
    return null
  }
}

async function insertOp(db: ReturnType<typeof createDb>, op: Op, userId: string) {
  await db
    .insertInto('op_log')
    .values({
      id: op.id,
      user_id: userId,
      hlc: op.hlc,
      device_id: op.device_id,
      entity_kind: op.entity_kind,
      entity_id: op.entity_id,
      op_type: op.op_type,
      payload: JSON.stringify(op.payload),
      schema_version: op.schema_version,
      applied_at: Date.now(),
    })
    .onConflict(oc => oc.column('id').doNothing())
    .execute()
}


function rowToRule(row: {
  id: string; period: string; interval_count: number; anchor_at: string; next_due_at: string;
  occurrences_so_far: number; end_condition_kind: string; end_until: string | null; end_count: number | null;
  is_active: number;
}): RecurringRule {
  return {
    id: row.id,
    period: row.period as RecurringRule['period'],
    interval_count: row.interval_count,
    anchor_at: row.anchor_at,
    next_due_at: row.next_due_at,
    occurrences_so_far: row.occurrences_so_far ?? 0,
    end_condition_kind: row.end_condition_kind as RecurringRule['end_condition_kind'],
    end_until: row.end_until,
    end_count: row.end_count,
    is_active: row.is_active,
  }
}

async function emitEntry(
  db: ReturnType<typeof createDb>,
  rule: RecurringRule,
  userId: string,
) {
  const opId = `recur-${rule.id}-${rule.next_due_at}`
  const exists = await db
    .selectFrom('op_log')
    .where('id', '=', opId)
    .select('id')
    .executeTakeFirst()
  if (exists) return

  const tpl = await db
    .selectFrom('recurring_rules')
    .where('id', '=', rule.id)
    .select(['amount', 'currency', 'direction', 'category_id', 'description', 'from_account_id', 'to_account_id', 'account_id', 'repays_loan_id'])
    .executeTakeFirst()
  if (!tpl) return

  // The same payment already imported from a bank alert (it can arrive before
  // the cron runs): link that entry to the rule and file it, instead of adding a
  // second one. The op keeps the rule's per-due id, so a re-run adds nothing.
  if (!(tpl.from_account_id && tpl.to_account_id) && rule.period !== 'daily') {
    const twin = await importedTwin(db, userId, rule.next_due_at, tpl)
    if (twin) {
      const link: Op = {
        id: opId,
        hlc: serverHlcFor(new Date().toISOString()),
        device_id: 'cron',
        user_id: userId,
        entity_kind: 'money',
        entity_id: twin.id,
        op_type: 'update',
        payload: fillFromRule(twin, { id: rule.id, ...tpl }),
        schema_version: 1,
      }
      await insertOp(db, link, userId)
      try { await materializeRow(db, link, userId) } catch (err) { console.error('recur twin materialize failed', err) }
      return
    }
  }

  // A rule with BOTH account ids emits a transfer; otherwise a money entry.
  // Stamped now, not at the due date: the cron runs hours after it, and a device
  // that synced in between has a cursor past the due date and would never pull it.
  const op = buildRecurOp(tpl, rule.id, rule.next_due_at, userId, new Date().toISOString())
  await insertOp(db, op, userId)

  // Transfers materialize via the shared materializer; money keeps its direct
  // insert (behavior unchanged from before recurring transfers existed).
  if (op.entity_kind === 'transfer') {
    await materializeRow(db, op, userId)
    return
  }

  const merged = applyOp(undefined, op)
  await db
    .insertInto('money_entries')
    .values({
      id: op.entity_id,
      user_id: userId,
      amount: tpl.amount,
      currency: tpl.currency,
      direction: tpl.direction,
      category_id: tpl.category_id,
      description: tpl.description,
      occurred_at: rule.next_due_at,
      source: 'recurring',
      raw_input: null,
      recurring_rule_id: rule.id,
      account_id: tpl.account_id ?? null,
      repays_loan_id: tpl.repays_loan_id ?? null,
      field_hlcs: JSON.stringify(merged.field_hlcs),
      deleted_at: null,
      created_at: merged.created_at,
      updated_at: merged.updated_at,
    })
    .onConflict(oc => oc.column('id').doNothing())
    .execute()
}

