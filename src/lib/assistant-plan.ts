import { z } from '@/lib/z'
import type { BudgetRow, MoneyEntryRow } from '@/lib/dexie'
import { isLeftOutOfSpend, isRepayment, owedByPerson, owesAndHolds, recordedTwin, withYourShare, type ShareLike } from '@/lib/shares'
import { formatDay } from '@/lib/format'
import { reviewQueue } from '@/lib/review-queue'
import { yearMonthInTz } from '@/lib/budget-exec'
import { paydayPeriodFor, periodKeyer, type PeriodCalendar } from '@/lib/money-period'
import { formatMinor } from '@/lib/currency'

/**
 * Assistant plans: one sentence → a short list of steps from a fixed catalogue,
 * run on the device over local data (spec:
 * docs/superpowers/specs/2026-11-23-lifeloom-assistant-plans-design.md).
 *
 * The model only ever names things (categories, accounts, merchants, a period)
 * and writes a reply template; it never sees entries, ids or amounts, and the
 * figures it refers to (`{s1.total}`) are filled in here. `runPlan` is a pure
 * DRY RUN: it works out every change without writing anything, so the card can
 * preview them and write only after the owner confirms.
 */

export const PLAN_MAX_STEPS = 8
export const PLAN_MAX_WRITES = 3
export const PLAN_MAX_CHANGES = 200

/** An ISO date-time; an offset ("2026-11-29T09:00:00+05:30") is accepted and normalised to UTC. */
const IsoTime = z.string().datetime({ offset: true }).transform(s => new Date(s).toISOString())

const PeriodSchema = z.object({
  from: IsoTime,
  to: IsoTime,
  label: z.string().min(1).max(40),
}).refine(p => p.from < p.to, { message: 'period.from must be before period.to' })

const StepId = z.string().regex(/^s[1-8]$/)
const Ref = z.string().regex(/^\$s[1-8]$/)
const Name = z.string().trim().min(1).max(60)

export const PlanWhereSchema = z.object({
  period: PeriodSchema.nullish(),
  direction: z.enum(['out', 'in']).default('out'),
  category: Name.nullish(),
  uncategorized: z.boolean().optional(),
  text_any: z.array(z.string().trim().min(2).max(40)).max(10).optional(),
  account: Name.nullish(),
  needs_review: z.boolean().optional(),
})

const StepSchema = z.discriminatedUnion('op', [
  z.object({ id: StepId, op: z.literal('find_money'), where: PlanWhereSchema }),
  z.object({ id: StepId, op: z.literal('total'), of: Ref }),
  z.object({ id: StepId, op: z.literal('breakdown'), of: Ref }),
  z.object({ id: StepId, op: z.literal('budget_status'), category: Name }),
  z.object({ id: StepId, op: z.literal('set_category'), entries: Ref, category: Name }),
  z.object({ id: StepId, op: z.literal('set_account'), entries: Ref, account: Name }),
  z.object({ id: StepId, op: z.literal('add_tag'), entries: Ref, tag: z.string().trim().min(1).max(40) }),
  z.object({ id: StepId, op: z.literal('say'), text: z.string().trim().min(1).max(400) }),
  // Stage 3: people, tasks and notes.
  z.object({ id: StepId, op: z.literal('paid_for'), entries: Ref, person: Name, portion: z.enum(['all', 'half']).default('all') }),
  z.object({ id: StepId, op: z.literal('mark_repayment'), entries: Ref, person: Name }),
  z.object({ id: StepId, op: z.literal('owed'), person: Name.nullish() }),
  z.object({ id: StepId, op: z.literal('create_task'), title: z.string().trim().min(1).max(200), due: IsoTime.nullish() }),
  z.object({ id: StepId, op: z.literal('create_note'), body: z.string().trim().min(1).max(2000), title: z.string().trim().min(1).max(200).nullish() }),
])

const WRITE_OPS = new Set(['set_category', 'set_account', 'add_tag', 'paid_for', 'mark_repayment', 'create_task', 'create_note'])

/** The steps the model may send, with the checks a schema alone can't express. */
export const AssistantPlanSchema = z.object({
  steps: z.array(StepSchema).min(1).max(PLAN_MAX_STEPS),
}).superRefine((plan, ctx) => {
  const seen = new Map<string, string>()   // id → op, of the steps so far
  let writes = 0
  plan.steps.forEach((step, i) => {
    if (seen.has(step.id)) ctx.addIssue({ code: 'custom', path: ['steps', i, 'id'], message: `duplicate step id ${step.id}` })
    const ref = 'of' in step ? step.of : 'entries' in step ? step.entries : null
    if (ref && seen.get(ref.slice(1)) !== 'find_money') {
      ctx.addIssue({ code: 'custom', path: ['steps', i], message: `${ref} must refer to an earlier find_money step` })
    }
    if (WRITE_OPS.has(step.op)) writes++
    seen.set(step.id, step.op)
  })
  if (writes > PLAN_MAX_WRITES) ctx.addIssue({ code: 'custom', path: ['steps'], message: `at most ${PLAN_MAX_WRITES} change steps` })
})

export type AssistantPlan = z.infer<typeof AssistantPlanSchema>
export type PlanStep = AssistantPlan['steps'][number]
export type AssistantPlanPayload = { kind: 'assistant_plan' } & AssistantPlan

/** The plan in `payload`, parsed (defaults applied, names trimmed), or null when it isn't one the client can run. */
export function toAssistantPlan(payload: unknown): AssistantPlanPayload | null {
  if (typeof payload !== 'object' || payload === null) return null
  if ((payload as { kind?: unknown }).kind !== 'assistant_plan') return null
  const parsed = AssistantPlanSchema.safeParse({ steps: (payload as { steps?: unknown }).steps })
  return parsed.success ? { kind: 'assistant_plan', ...parsed.data } : null
}

/** True when `payload` is an assistant plan the client can run (see `toAssistantPlan`). */
export function isAssistantPlan(payload: unknown): payload is AssistantPlanPayload {
  return toAssistantPlan(payload) !== null
}

// ── Running a plan ───────────────────────────────────────────────────────────

export type PlanCategory = { id: string; name: string; kind: 'spend' | 'income'; is_archived?: number; deleted_at?: string | null; created_at?: string }
export type PlanAccount = { id: string; name: string; is_archived?: number; deleted_at?: string | null }
export type PlanPerson = { id: string; name: string; is_archived?: number; deleted_at?: string | null }

export type PlanContext = {
  /** Every money entry (deleted ones are ignored). */
  entries: MoneyEntryRow[]
  shares: ShareLike[]
  /** ALL categories, archived and deleted too, so old entries still resolve by name. */
  categories: PlanCategory[]
  accounts: PlanAccount[]
  budgets: BudgetRow[]
  primaryCurrency: string
  tz: string
  nowIso: string
  /** How the request came in; tasks and notes the plan adds are marked with it. Defaults to 'manual'. */
  source?: 'voice' | 'manual'
  /** Minor units in `currency` → minor units in the primary currency. */
  toPrimary: (amount: number, currency: string, occurredAt: string) => number
  /** People (archived too, so names still resolve for `owed`); only active ones can be named in a change. */
  people?: PlanPerson[]
  /** Ids for records a plan creates (shares, tasks, notes). Defaults to crypto.randomUUID. */
  newId?: () => string
  /** The owner's money months (src/lib/money-period.ts); calendar months in `tz` when absent. */
  months?: PeriodCalendar
}

export type PlanChange = {
  entryId: string
  field: 'category_id' | 'account_id' | 'tags' | 'settles_person_id'
  from: string | null | string[]
  to: string | null | string[]
}

/** A record a plan creates: a share ("Priya owes all of it"), a task or a note. */
export type PlanCreate =
  | { kind: 'expense_share'; entityId: string; payload: { money_entry_id: string; person_id: string; amount: number; settled_at: null; settled_account_id: null; note: null } }
  | { kind: 'task'; entityId: string; payload: { title: string; due_at: string | null; priority: 'medium'; completed_at: null; source: 'voice' | 'manual'; raw_input: null; tags: string[] } }
  | { kind: 'note'; entityId: string; payload: { title: string | null; body: string; tags: string[]; occurred_at: string; source: 'voice' | 'manual' } }

/** One change step as the preview shows it: "File 6 entries under Food", "SWIGGY ×4, ZOMATO ×2 · ₹2,340". */
export type PlanWrite = { stepId: string; label: string; done: string; detail: string; changes: PlanChange[]; creates: PlanCreate[] }

export type PlanRun = {
  writes: PlanWrite[]
  /** The reply, figures filled in on the device. */
  reply: string
  /** Blocking: shown instead of the preview, and nothing can be applied. */
  problems: string[]
}

const norm = (s: string) => s.trim().toLocaleLowerCase()
const time = (iso: string) => new Date(iso).getTime()

/**
 * True when `needle` starts a word of `hay` ("uber" matches "UBER *TRIP" and
 * "UBER EATS", "ola" matches "OLA CABS" but not "COCA COLA" or "MOTOROLA").
 */
export function matchesWord(hay: string, needle: string): boolean {
  const h = norm(hay)
  const n = norm(needle)
  if (!n) return false
  let at = h.indexOf(n)
  while (at !== -1) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(h[at - 1])) return true
    at = h.indexOf(n, at + 1)
  }
  return false
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const entriesWord = (n: number) => plural(n, 'entry', 'entries')

/** "#Work Trip" → "work-trip", the way tags are compared. */
export function normaliseTag(tag: string): string {
  return tag.trim().replace(/^#+/, '').toLocaleLowerCase().replace(/\s+/g, '-').slice(0, 40)
}

export function runPlan(plan: AssistantPlan, ctx: PlanContext): PlanRun {
  // A working copy, so later steps see earlier (not yet written) changes.
  const working = new Map<string, MoneyEntryRow>()
  for (const e of ctx.entries) if (!e.deleted_at) working.set(e.id, { ...e })
  // Shares too: a "paid for" step adds some, and later totals must see them.
  const workingShares: ShareLike[] = ctx.shares.filter(sh => !sh.deleted_at)
  const people = ctx.people ?? []
  const activePeople = people.filter(pp => !pp.deleted_at && !pp.is_archived)
  const newId = ctx.newId ?? (() => crypto.randomUUID())
  const problems = new Set<string>()
  const writes: PlanWrite[] = []
  const values = new Map<string, Record<string, string>>()
  const found = new Map<string, { ids: string[]; direction: 'out' | 'in' }>()
  const replies: string[] = []
  let lastSummary = ''

  const categoryName = new Map(ctx.categories.map(c => [c.id, c.name]))
  const activeCategories = ctx.categories.filter(c => !c.deleted_at && !c.is_archived)
  const liveAccounts = ctx.accounts.filter(a => !a.deleted_at)
  const activeAccounts = liveAccounts.filter(a => !a.is_archived)
  const money = (minor: number) => formatMinor(minor, ctx.primaryCurrency)

  // Your share, in the primary currency (the spend view: repayments are never found anyway).
  const spendTotal = (list: MoneyEntryRow[]) =>
    withYourShare(list, workingShares).reduce((n, e) => n + ctx.toPrimary(e.amount, e.currency, e.occurred_at), 0)

  // "SWIGGY ×4, ZOMATO ×2 +3 more": the preview must not hide that other merchants matched too.
  const merchants = (list: MoneyEntryRow[]) => {
    const counts = new Map<string, number>()
    for (const e of list) {
      const label = e.merchant || e.description || 'Untitled'
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
    const shown = sorted.slice(0, 3).map(([m, n]) => `${m} ×${n}`).join(', ')
    const rest = sorted.length - 3
    return rest > 0 ? `${shown} +${rest} more` : shown
  }

  const describe = (ids: string[], direction: 'out' | 'in') => {
    const list = ids.map(id => working.get(id)!).filter(Boolean)
    const total = money(spendTotal(list))
    const summary = list.length === 0
      ? (direction === 'out' ? 'No spending found' : 'No money in found')
      : `${entriesWord(list.length)}, ${total}`
    return { count: String(list.length), total, merchants: merchants(list) || 'none', summary }
  }

  function findCategoryIds(name: string): Set<string> | null {
    const ids = ctx.categories.filter(c => norm(c.name) === norm(name)).map(c => c.id)
    if (ids.length === 0) { problems.add(`There’s no category called “${name}”.`); return null }
    return new Set(ids)
  }

  function find(where: z.infer<typeof PlanWhereSchema>): string[] {
    let list = [...working.values()].filter(e => !isLeftOutOfSpend(e) && e.direction === where.direction)
    if (where.period) {
      // "This month" from the model is a calendar month; in payday mode it means the payday month.
      const period = (ctx.months && paydayPeriodFor(where.period, ctx.months, ctx.tz, time(ctx.nowIso))) ?? where.period
      const from = time(period.from)
      const to = time(period.to)
      list = list.filter(e => time(e.occurred_at) >= from && time(e.occurred_at) < to)
    }
    if (where.category) {
      const ids = findCategoryIds(where.category)
      list = ids ? list.filter(e => e.category_id && ids.has(e.category_id)) : []
    }
    if (where.uncategorized) list = list.filter(e => !e.category_id)
    if (where.text_any?.length) {
      const needles = where.text_any
      list = list.filter(e => {
        const hay = `${e.merchant ?? ''} ${e.description ?? ''}`
        return needles.some(n => matchesWord(hay, n))
      })
    }
    if (where.account) {
      const acc = liveAccounts.filter(a => norm(a.name) === norm(where.account!))
      if (acc.length === 0) { problems.add(`There’s no account called “${where.account}”.`); list = [] }
      else { const ids = new Set(acc.map(a => a.id)); list = list.filter(e => e.account_id && ids.has(e.account_id)) }
    }
    if (where.needs_review) {
      const queued = new Set(reviewQueue([...working.values()], activeAccounts.length).map(i => i.entry.id))
      list = list.filter(e => queued.has(e.id))
    }
    return list.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)).map(e => e.id)
  }

  // The cap is on the whole plan: every change is one op, and they all go out in one batch.
  let totalChanges = 0
  function capped(n: number): boolean {
    totalChanges += n
    if (totalChanges <= PLAN_MAX_CHANGES) return false
    problems.add(`That would make ${totalChanges} changes; the most at once is ${PLAN_MAX_CHANGES}. Try a shorter period or a specific merchant.`)
    return true
  }

  // One category per name and kind, chosen the same way for filing and for the
  // budget (the copy that has a budget, else the oldest), so "file under Food
  // and show my Food budget" always talks about the same Food.
  function pickCategory(name: string, kind: 'spend' | 'income'): PlanCategory | undefined {
    const copies = activeCategories.filter(c => c.kind === kind && norm(c.name) === norm(name))
    const budgeted = copies.filter(c => ctx.budgets.some(b => !b.deleted_at && b.category_id === c.id))
    const byAge = (a: PlanCategory, b: PlanCategory) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id)
    return (budgeted.length ? budgeted : copies).sort(byAge)[0]
  }

  function recordWrite(stepId: string, label: string, done: string, nothing: string, changes: PlanChange[], creates: PlanCreate[] = [], detail?: string) {
    const count = changes.length + creates.length
    if (count === 0) {
      values.set(stepId, { count: '0', summary: nothing })
      lastSummary = nothing
      return
    }
    capped(count)
    const list = changes.map(c => working.get(c.entryId)!)
    writes.push({ stepId, label, done, detail: detail ?? `${merchants(list)} · ${money(spendTotal(list))}`, changes, creates })
    values.set(stepId, { count: String(count), summary: done })
    lastSummary = done
  }

  function pickPerson(name: string): PlanPerson | undefined {
    const pp = activePeople.find(x => norm(x.name) === norm(name))
    if (!pp) problems.add(`There’s no person called “${name}”. Add them on the People page first.`)
    return pp
  }

  // Owed per person in the primary currency: positive = they owe you, negative = you hold theirs.
  function owedNow() {
    return owedByPerson([...working.values()], workingShares, people).map(r => {
      const { owes, holds } = owesAndHolds(r)
      const sum = (list: [string, number][]) => list.reduce((t, [c, a]) => t + ctx.toPrimary(a, c, ctx.nowIso), 0)
      return { personId: r.personId, name: r.name, owes: sum(owes), holds: sum(holds) }
    })
  }

  for (const step of plan.steps) {
    switch (step.op) {
      case 'find_money': {
        const ids = find(step.where)
        found.set(step.id, { ids, direction: step.where.direction })
        const v = describe(ids, step.where.direction)
        values.set(step.id, v)
        lastSummary = v.summary
        break
      }
      case 'total': {
        const f = found.get(step.of.slice(1))!
        const v = describe(f.ids, f.direction)
        values.set(step.id, v)
        lastSummary = v.summary
        break
      }
      case 'breakdown': {
        const f = found.get(step.of.slice(1))!
        const byName = new Map<string, number>()
        for (const e of withYourShare(f.ids.map(id => working.get(id)!), workingShares)) {
          const name = e.category_id ? categoryName.get(e.category_id) ?? 'Uncategorized' : 'Uncategorized'
          byName.set(name, (byName.get(name) ?? 0) + ctx.toPrimary(e.amount, e.currency, e.occurred_at))
        }
        const top = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, a]) => `${n} ${money(a)}`).join(' · ')
        const summary = top || (f.direction === 'out' ? 'No spending found' : 'No money in found')
        values.set(step.id, { top: summary, summary })
        lastSummary = summary
        break
      }
      case 'budget_status': {
        const cat = pickCategory(step.category, 'spend')
        if (!cat) { problems.add(`There’s no spending category called “${step.category}”.`); break }
        const periodOf = ctx.months ? periodKeyer(ctx.months, ctx.tz) : (iso: string) => yearMonthInTz(iso, ctx.tz)
        const month = periodOf(ctx.nowIso)
        // Spending counts every copy of the name, the way breakdowns merge same-name buckets.
        const sameName = new Set(ctx.categories.filter(c => c.kind === 'spend' && norm(c.name) === norm(cat.name)).map(c => c.id))
        const thisMonth = [...working.values()].filter(e =>
          !isLeftOutOfSpend(e) && e.direction === 'out' && !!e.category_id && sameName.has(e.category_id) && periodOf(e.occurred_at) === month)
        const spent = spendTotal(thisMonth)
        const budget = ctx.budgets.find(b => !b.deleted_at && b.category_id === cat.id)
        const summary = budget
          ? `${cat.name}: ${money(spent)} of ${money(budget.amount)} this month, ${spent <= budget.amount ? `${money(budget.amount - spent)} left` : `${money(spent - budget.amount)} over`}`
          : `${cat.name}: ${money(spent)} this month, no budget set`
        values.set(step.id, {
          spent: money(spent),
          budget: budget ? money(budget.amount) : 'no budget',
          left: budget ? money(budget.amount - spent) : '—',
          summary,
        })
        lastSummary = summary
        break
      }
      case 'set_category': {
        const f = found.get(step.entries.slice(1))!
        const kind = f.direction === 'out' ? 'spend' : 'income'
        const named = activeCategories.filter(c => norm(c.name) === norm(step.category))
        const cat = pickCategory(step.category, kind)
        if (!cat) {
          if (named.length > 0) problems.add(`“${named[0].name}” is ${named[0].kind === 'income' ? 'an income' : 'a spending'} category, so it can’t hold ${kind === 'spend' ? 'spending' : 'money in'}.`)
          else problems.add(`There’s no active category called “${step.category}”.`)
          break
        }
        const changes: PlanChange[] = []
        for (const id of f.ids) {
          const e = working.get(id)!
          if (e.category_id === cat.id) continue
          changes.push({ entryId: id, field: 'category_id', from: e.category_id, to: cat.id })
          working.set(id, { ...e, category_id: cat.id })
        }
        recordWrite(step.id, `File ${entriesWord(changes.length)} under ${cat.name}`,
          `Filed ${entriesWord(changes.length)} under ${cat.name}`, `Nothing to change: already under ${cat.name}`, changes)
        break
      }
      case 'set_account': {
        const f = found.get(step.entries.slice(1))!
        const acc = activeAccounts.find(a => norm(a.name) === norm(step.account))
        if (!acc) { problems.add(`There’s no account called “${step.account}”.`); break }
        const changes: PlanChange[] = []
        for (const id of f.ids) {
          const e = working.get(id)!
          if (e.account_id === acc.id) continue
          // A payment can't be moved onto the card or loan it pays: that would undo it.
          if (e.pays_account_id === acc.id || e.repays_loan_id === acc.id) continue
          changes.push({ entryId: id, field: 'account_id', from: e.account_id, to: acc.id })
          working.set(id, { ...e, account_id: acc.id })
        }
        recordWrite(step.id, `Move ${entriesWord(changes.length)} to ${acc.name}`,
          `Moved ${entriesWord(changes.length)} to ${acc.name}`, `Nothing to change: already in ${acc.name}`, changes)
        break
      }
      case 'add_tag': {
        const f = found.get(step.entries.slice(1))!
        const tag = normaliseTag(step.tag)
        if (!tag) { problems.add('That tag is empty.'); break }
        const changes: PlanChange[] = []
        for (const id of f.ids) {
          const e = working.get(id)!
          const tags = e.tags ?? []
          if (tags.map(normaliseTag).includes(tag) || tags.length >= 20) continue
          const next = [...tags, tag]
          changes.push({ entryId: id, field: 'tags', from: tags, to: next })
          working.set(id, { ...e, tags: next })
        }
        recordWrite(step.id, `Tag ${entriesWord(changes.length)} #${tag}`,
          `Tagged ${entriesWord(changes.length)} #${tag}`, `Nothing to change: already tagged #${tag}`, changes)
        break
      }
      case 'paid_for': {
        const f = found.get(step.entries.slice(1))!
        if (f.direction !== 'out') { problems.add('Paying for someone is money going out: find it with direction "out".'); break }
        const person = pickPerson(step.person)
        if (!person) break
        const creates: PlanCreate[] = []
        const covered: MoneyEntryRow[] = []
        let alreadyOwes = 0
        let cappedLower = false
        for (const id of f.ids) {
          const e = working.get(id)!
          if (e.direction !== 'out') continue
          const onEntry = workingShares.filter(sh => sh.money_entry_id === id)
          if (onEntry.some(sh => sh.person_id === person.id)) { alreadyOwes++; continue }
          const left = e.amount - onEntry.reduce((t, sh) => t + sh.amount, 0)
          const wanted = step.portion === 'half' ? Math.floor(e.amount / 2) : e.amount
          const amount = Math.min(left, wanted)
          if (amount <= 0) continue
          if (amount < wanted) cappedLower = true
          const share = { money_entry_id: id, person_id: person.id, amount, settled_at: null, settled_account_id: null, note: null } as const
          const entityId = newId()
          creates.push({ kind: 'expense_share', entityId, payload: { ...share } })
          workingShares.push({ id: entityId, ...share })
          covered.push(e)
        }
        const owedTotal = money(covered.reduce((t, e) => {
          const mine = creates.find(c => c.kind === 'expense_share' && c.payload.money_entry_id === e.id)!
          return t + ctx.toPrimary((mine.payload as { amount: number }).amount, e.currency, e.occurred_at)
        }, 0))
        // Other people's shares can leave less than asked: then it is only "part of" it.
        const how = cappedLower ? 'part' : step.portion === 'half' ? 'half' : 'all'
        recordWrite(step.id, `${person.name} owes ${how} of ${entriesWord(creates.length)}`,
          `${person.name} owes you ${owedTotal} for ${entriesWord(creates.length)}`,
          alreadyOwes > 0 ? `Nothing to change: ${person.name} already owes on these` : 'Nothing to change: nothing left to share on these', [], creates,
          `${merchants(covered)} · ${owedTotal} owed`)
        break
      }
      case 'mark_repayment': {
        const f = found.get(step.entries.slice(1))!
        if (f.direction !== 'in') { problems.add('A repayment is money coming in: find it with direction "in".'); break }
        const person = pickPerson(step.person)
        if (!person) break
        const changes: PlanChange[] = []
        let twins = 0
        for (const id of f.ids) {
          const e = working.get(id)!
          if (isRepayment(e)) continue
          // Already recorded by hand ("Arun paid me 300")? Tagging this too would
          // count the same money twice; Needs you offers to merge the two.
          if (recordedTwin(e, [...working.values()])) { twins++; continue }
          changes.push({ entryId: id, field: 'settles_person_id', from: e.settles_person_id ?? null, to: person.id })
          working.set(id, { ...e, settles_person_id: person.id })
        }
        const credits = (k: number) => plural(k, 'credit', 'credits')
        const twinNote = twins === 0 ? ''
          : `${twins === 1 ? '1 credit matches a repayment' : `${twins} credits match repayments`} you recorded by hand; merge ${twins === 1 ? 'it' : 'them'} in Needs you`
        const marked = changes.map(c => working.get(c.entryId)!)
        const inTotal = money(marked.reduce((t, e) => t + ctx.toPrimary(e.amount, e.currency, e.occurred_at), 0))
        recordWrite(step.id, `Count ${credits(changes.length)} as ${person.name} paying you back`,
          `Counted ${credits(changes.length)} as ${person.name} paying you back${twinNote ? ` (${twinNote})` : ''}`,
          twinNote ? `Nothing to change: ${twinNote}` : 'Nothing to change: no money in matched', changes, [],
          `${merchants(marked)} · ${inTotal}${twinNote ? ` · ${twinNote}` : ''}`)
        break
      }
      case 'owed': {
        const rows = owedNow()
        let summary: string
        let total: number
        if (step.person) {
          // A live person first; an archived one still answers; a deleted one never does.
          const pp = activePeople.find(x => norm(x.name) === norm(step.person!))
            ?? people.find(x => !x.deleted_at && norm(x.name) === norm(step.person!))
          if (!pp) { problems.add(`There’s no person called “${step.person}”. Add them on the People page first.`); break }
          const r = rows.find(x => x.personId === pp.id)
          total = r?.owes ?? 0
          summary = r && r.owes > 0 ? `${pp.name} owes you ${money(r.owes)}`
            : r && r.holds > 0 ? `You hold ${money(r.holds)} of ${pp.name}’s`
            : `${pp.name} is settled up`
        } else {
          const owing = rows.filter(r => r.owes > 0).sort((a, b) => b.owes - a.owes)
          total = owing.reduce((t, r) => t + r.owes, 0)
          summary = owing.length === 0 ? 'Nobody owes you anything'
            : `People owe you ${money(total)}: ${owing.map(r => `${r.name} ${money(r.owes)}`).join(', ')}`
        }
        values.set(step.id, { total: money(total), summary })
        lastSummary = summary
        break
      }
      case 'create_task': {
        const due = step.due ?? null
        const create: PlanCreate = {
          kind: 'task', entityId: newId(),
          payload: { title: step.title, due_at: due, priority: 'medium', completed_at: null, source: ctx.source ?? 'manual', raw_input: null, tags: [] },
        }
        recordWrite(step.id, `Add task “${step.title}”${due ? `, due ${formatDay(due, ctx.tz)}` : ''}`,
          `Added task “${step.title}”`, '', [], [create], due ? 'Goes on your Tasks list' : 'Goes on your Tasks list, no due date')
        break
      }
      case 'create_note': {
        const title = step.title ?? null
        const create: PlanCreate = {
          kind: 'note', entityId: newId(),
          payload: { title, body: step.body, tags: [], occurred_at: ctx.nowIso, source: ctx.source ?? 'manual' },
        }
        const name = title ?? (step.body.length > 40 ? `${step.body.slice(0, 40)}…` : step.body)
        recordWrite(step.id, `Save note “${name}”`, `Saved note “${name}”`, '', [], [create],
          step.body.length > 80 ? `${step.body.slice(0, 80)}…` : step.body)
        break
      }
      case 'say': {
        replies.push(step.text.replace(/\{(s[1-8])\.([a-z_]+)\}/g, (_m, id: string, field: string) => {
          const v = values.get(id)
          return v && Object.hasOwn(v, field) ? v[field] : '—'
        }))
        break
      }
    }
  }

  return { writes, reply: replies.length > 0 ? replies.join(' ') : lastSummary, problems: [...problems] }
}
