import Dexie, { type EntityTable, type Table, type Transaction } from 'dexie'
import type { Op, EntityRow } from '@/types/ops'
import { applyOps } from '@/lib/op-log'
import type { MoneyPayload } from '@/lib/op-schemas/money'

type SyncMeta = {
  key: string
  value: string
}

type VoiceQueueItem = {
  id: string
  blob: Blob
  created_at: string
  retry_count: number
  // 'parsed': read back while the app was in the background, waiting to be
  // shown as the confirmation chip (`result`). Not indexed: no schema change.
  status: 'queued' | 'transcribing' | 'parsed' | 'done' | 'failed'
  result?: { intent?: string; payload: unknown; transcript: string }
}

export type InsightRow = {
  id: string
  user_id: string
  period: 'weekly'
  starts_at: string
  ends_at: string
  summary: string
  metrics: string             // JSON string (deserialize on client)
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type ReceiptQueueItem = {
  id: string
  blob: Blob
  created_at: string
  retry_count: number
  status: 'queued' | 'processing' | 'done' | 'failed'
}

export type ReceiptDraftRow = {
  id: string
  payload: MoneyPayload
  created_at: string
}

export type WidgetRow = {
  id: string
  user_id: string
  label: string | null
  type: string | null
  sort_order: number
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type CategoryRow = {
  id: string
  user_id: string
  name: string
  kind: 'spend' | 'income'
  icon: string | null
  color: string | null
  sort_order: number
  is_archived: number
  match_merchants?: string | null   // JSON array of merchants filed here automatically
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type RecurringRuleRow = {
  id: string
  user_id: string
  amount: number
  currency: string
  direction: 'out' | 'in'
  category_id: string | null
  description: string | null
  period: 'daily' | 'weekly' | 'monthly' | 'yearly'
  interval_count: number
  anchor_at: string
  next_due_at: string
  end_condition_kind: 'never' | 'until' | 'count'
  end_until: string | null
  end_count: number | null
  occurrences_so_far: number
  is_active: number
  from_account_id?: string | null   // transfer rule: source account (optional keeps fixtures lean)
  to_account_id?: string | null     // transfer rule: destination account
  account_id?: string | null        // money rule: the account each entry is on
  repays_loan_id?: string | null    // money rule: each entry pays down this loan
  limit_hold?: number | null        // instalment plan: what it holds on the card's limit
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type MoneyEntryRow = {
  id: string
  user_id: string
  amount: number
  currency: string
  direction: 'out' | 'in'
  category_id: string | null
  description: string | null
  occurred_at: string
  source: 'voice' | 'manual' | 'recurring' | 'receipt' | 'sms' | 'email'
  receipt_key: string | null
  raw_input: string | null
  recurring_rule_id: string | null
  merchant: string | null
  tags: string[]
  account_id: string | null
  split_group_id?: string | null   // optional: set on split parts; absent on ordinary entries (keeps fixtures lean)
  settles_person_id?: string | null   // optional: set on repayments (see src/lib/shares.ts)
  pays_account_id?: string | null     // optional: a card bill payment, the card it paid (see src/lib/shares.ts)
  repays_loan_id?: string | null      // optional: a loan EMI, the loan it pays down (see src/lib/loans.ts)
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type TaskRow = {
  id: string
  user_id: string
  title: string
  due_at: string | null
  priority: 'low' | 'medium' | 'high'
  completed_at: string | null
  source: 'voice' | 'manual' | 'recurring'
  raw_input: string | null
  recur_period: 'daily' | 'weekly' | 'monthly' | 'yearly' | null
  recur_interval: number | null
  tags: string[]
  project_id: string | null
  parent_id: string | null
  nudge_muted_at?: string | null
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type LearningRow = {
  id: string
  user_id: string
  text: string
  tags: string[]
  attribution: string | null
  source: 'voice' | 'manual'
  occurred_at: string
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type NoteRow = {
  id: string
  user_id: string
  title: string | null
  body: string
  tags: string[]
  source: 'voice' | 'manual'
  occurred_at: string
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type BudgetRow = {
  id: string            // === category_id (1:1)
  user_id: string
  category_id: string
  amount: number        // minor units, in `currency`
  currency: string
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type AccountRow = {
  id: string
  user_id: string
  name: string
  type: 'asset' | 'liability'
  opening_balance: number         // minor units, account currency
  currency: string
  icon: string | null
  is_archived: number
  match_hints: string | null
  is_default?: number             // 0/1; absent on accounts created before migration 0027
  liability_kind?: 'card' | 'loan' | null   // a liability is a card unless 'loan' (migration 0037)
  credit_limit?: number | null              // a card's limit, minor units (migration 0038)
  limit_shared_with?: string | null         // the card whose limit this card shares
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type GoalRow = {
  id: string
  user_id: string
  name: string
  target_amount: number
  currency: string
  icon: string | null
  account_id: string | null
  saved_amount: number
  target_date: string | null
  is_archived: number
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type PersonRow = {
  id: string
  user_id: string
  name: string
  is_archived?: number              // 0/1; optional like AccountRow so fixtures stay lean
  match_names?: string | null       // JSON array of names their bank alerts use
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type ExpenseShareRow = {
  id: string
  user_id: string
  money_entry_id: string
  person_id: string
  amount: number                    // minor units, the entry's currency
  settled_at?: string | null        // ISO when marked paid; null/absent = outstanding
  settled_account_id?: string | null
  note?: string | null
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type TransferRow = {
  id: string
  user_id: string
  from_account_id: string
  to_account_id: string
  amount: number
  currency: string
  occurred_at: string
  note: string | null
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type HabitRow = {
  id: string
  user_id: string
  name: string
  icon: string | null
  is_archived: number
  schedule: string | null
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type HabitLogRow = {
  id: string
  user_id: string
  habit_id: string
  day: string
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type ProjectRow = {
  id: string
  user_id: string
  name: string
  color: string | null
  archived: 0 | 1
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type FxRateRow = {
  date: string                  // 'YYYY-MM-DD'
  base: string                  // 'EUR' from ECB
  target: string                // ISO 4217
  rate: number
  // Compound primary key in Dexie is [date+target] — `base` is implicitly 'EUR'.
}

export type JournalRow = {
  id: string
  user_id: string
  body: string
  mood: string | null
  occurred_at: string
  source: string
  field_hlcs: Record<string, string>
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/**
 * An op made on this device that the server hasn't acknowledged yet. Ops pulled
 * from the server never enter it. Replaces the `synced_op_ids` list in sync_meta,
 * which held every op id ever sent and was rewritten whole on every sync round.
 */
export type OutboxRow = { id: string; hlc: string }

export class PulseDb extends Dexie {
  op_log!: EntityTable<Op, 'id'>
  outbox!: EntityTable<OutboxRow, 'id'>
  widgets!: EntityTable<WidgetRow, 'id'>
  sync_meta!: EntityTable<SyncMeta, 'key'>
  voice_queue!: EntityTable<VoiceQueueItem, 'id'>
  categories!: EntityTable<CategoryRow, 'id'>
  recurring_rules!: EntityTable<RecurringRuleRow, 'id'>
  money_entries!: EntityTable<MoneyEntryRow, 'id'>
  tasks!: EntityTable<TaskRow, 'id'>
  insights!: EntityTable<InsightRow, 'id'>
  receipt_queue!: EntityTable<ReceiptQueueItem, 'id'>
  learning_entries!: EntityTable<LearningRow, 'id'>
  note_entries!: EntityTable<NoteRow, 'id'>
  budgets!: EntityTable<BudgetRow, 'id'>
  accounts!: EntityTable<AccountRow, 'id'>
  goals!: EntityTable<GoalRow, 'id'>
  transfers!: EntityTable<TransferRow, 'id'>
  habits!: EntityTable<HabitRow, 'id'>
  habit_logs!: EntityTable<HabitLogRow, 'id'>
  journal_entries!: EntityTable<JournalRow, 'id'>
  receipt_drafts!: EntityTable<ReceiptDraftRow, 'id'>
  projects!: EntityTable<ProjectRow, 'id'>
  people!: EntityTable<PersonRow, 'id'>
  expense_shares!: EntityTable<ExpenseShareRow, 'id'>
  fx_rates!: Table<FxRateRow>

  constructor() {
    super('pulse')
    this.version(1).stores({
      op_log: 'id, hlc, entity_kind, entity_id',
      widgets: 'id, user_id, updated_at',
      sync_meta: 'key',
      voice_queue: 'id, status, created_at',
    })
    this.version(2).stores({
      categories:      'id, user_id, [user_id+kind], sort_order',
      recurring_rules: 'id, user_id, next_due_at, is_active',
      money_entries:   'id, user_id, occurred_at, [user_id+occurred_at], category_id, recurring_rule_id',
    })
    this.version(3).stores({
      tasks:    'id, user_id, due_at, completed_at, [user_id+due_at], [user_id+completed_at]',
      fx_rates: '[date+target], target, date',
    })
    this.version(4).stores({
      insights: 'id, user_id, [user_id+starts_at]',
      receipt_queue: 'id, status, created_at',
    })
    this.version(5).stores({
      learning_entries: 'id, user_id, occurred_at, *tags',
    })
    this.version(6).stores({
      note_entries: 'id, user_id, occurred_at, *tags',
    })
    this.version(7).stores({
      budgets: 'id, user_id, category_id, [user_id+category_id]',
    })
    this.version(8).stores({
      receipt_drafts: 'id, created_at',
    })
    this.version(9).stores({
      projects: 'id, user_id',
    })
    this.version(10).stores({
      accounts: 'id, user_id, [user_id+type]',
    })
    this.version(11).stores({
      goals: 'id, user_id',
    })
    this.version(12).stores({
      transfers: 'id, user_id',
    })
    this.version(13).stores({
      habits: 'id, user_id',
      habit_logs: 'id, user_id, [user_id+day]',
    })
    this.version(14).stores({
      journal_entries: 'id, user_id, occurred_at',
    })
    this.version(15).stores({
      people: 'id, user_id',
      expense_shares: 'id, user_id, money_entry_id, person_id, [user_id+person_id]',
    }).upgrade(async tx => {
      // A tab still running the previous bundle may already have pulled
      // 'person' / 'expense_share' ops: it stored them in op_log, applied
      // nothing (no case for the kind) and moved its cursor past them. Replay
      // them here so the rows exist once the new code opens the database.
      // No-op on a fresh install; idempotent (applyOps dedupes by op id).
      const ops = await tx.table('op_log').where('entity_kind').anyOf('person', 'expense_share').toArray() as Op[]
      await replayOpsInto(tx, ops)
    })
    this.version(16).stores({
      outbox: 'id, hlc',
    }).upgrade(moveSyncedListToOutbox)
  }
}

/**
 * Dexie v16 upgrade: move "what still has to be sent" from the synced_op_ids list
 * (everything already sent) to the outbox (only what hasn't been). Every op not
 * on the list goes in, then the list is dropped. One pass, once.
 */
export async function moveSyncedListToOutbox(tx: Transaction) {
  const meta = await tx.table('sync_meta').get('synced_op_ids') as { value?: string } | undefined
  const synced = new Set((meta?.value ?? '').split(',').filter(Boolean))
  const pending: OutboxRow[] = []
  await tx.table('op_log').each((op: Op) => { if (!synced.has(op.id)) pending.push({ id: op.id, hlc: op.hlc }) })
  if (pending.length) await tx.table('outbox').bulkPut(pending)
  await tx.table('sync_meta').delete('synced_op_ids')
}

export const db = new PulseDb()

/** Rebuild rows for the given ops from scratch (grouped per entity, HLC order) into their tables. */
export async function replayOpsInto(tx: Transaction, ops: Op[]) {
  const groups = new Map<string, Op[]>()
  for (const op of ops) {
    const key = `${op.entity_kind}|${op.entity_id}`
    const list = groups.get(key)
    if (list) list.push(op)
    else groups.set(key, [op])
  }
  for (const group of groups.values()) {
    const table = REPLAY_TABLES[group[0].entity_kind]
    if (!table) continue
    const row: EntityRow | undefined = applyOps(undefined, group)
    if (row) await tx.table(table).put(row)
  }
}

const REPLAY_TABLES: Partial<Record<Op['entity_kind'], string>> = {
  person: 'people',
  expense_share: 'expense_shares',
}

export async function resetDb() {
  await db.op_log.clear()
  await db.outbox.clear()
  await db.widgets.clear()
  await db.sync_meta.clear()
  await db.voice_queue.clear()
  await db.categories.clear()
  await db.recurring_rules.clear()
  await db.money_entries.clear()
  await db.tasks.clear()
  await db.insights.clear()
  await db.receipt_queue.clear()
  await db.learning_entries.clear()
  await db.note_entries.clear()
  await db.budgets.clear()
  await db.accounts.clear()
  await db.goals.clear()
  await db.transfers.clear()
  await db.habits.clear()
  await db.habit_logs.clear()
  await db.journal_entries.clear()
  await db.projects.clear()
  await db.receipt_drafts.clear()
  await db.people.clear()
  await db.expense_shares.clear()
  await db.fx_rates.clear()
}
