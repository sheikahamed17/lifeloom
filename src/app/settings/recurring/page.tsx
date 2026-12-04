'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { authClient } from '@/lib/auth-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useRecurringRules } from '@/hooks/use-recurring-rules'
import { useCategories } from '@/hooks/use-categories'
import { useAllCategories } from '@/hooks/use-all-categories'
import { useAllAccounts } from '@/hooks/use-all-accounts'
import { useAccounts } from '@/hooks/use-accounts'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import { editableAmount, formatMajor, formatMinor, parseAmountFor } from '@/lib/currency'
import { endForPaymentsLeft, endUntilDay, nextDueOnOrAfter, remainingPayments, ruleHasEnded } from '@/lib/recurring'
import { dayKeyer } from '@/lib/money-period'
import { isCard, isLoan } from '@/lib/loans'
import type { AccountRow, CategoryRow, RecurringRuleRow } from '@/lib/dexie'
import { FormField, SELECT_CLASS } from '../_ui'
import { formatDay } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { PageShell } from '@/components/layout/page-shell'
import { UndoProvider, useUndo } from '@/components/providers/undo-provider'

const BACK = { href: '/settings', label: 'Settings' }
const DESCRIPTION = 'To make a new rule, turn on Repeat this entry when you add an entry. Edit a rule to set its account or when it ends.'
const PERIOD_NOUN = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' } as const

export default function RecurringSettingsPage() {
  return (
    <UndoProvider>
      <RecurringSettingsPageInner />
    </UndoProvider>
  )
}

function RecurringSettingsPageInner() {
  const router = useRouter()
  const undo = useUndo()
  const [userId, setUserId] = useState<string | null>(null)
  const { prefs } = useUserPrefs()

  useEffect(() => {
    authClient.getSession().then(res => {
      if (!res.data?.user) router.replace('/login')
      else setUserId(res.data.user.id)
    })
  }, [router])

  const rules = useRecurringRules(userId ?? undefined)
  const categories = useCategories(userId ?? undefined)
  // Names on screen resolve across every category, archived ones included.
  const allCategories = useAllCategories(userId ?? undefined)
  const categoryById = useMemo(() => new Map(allCategories.map(c => [c.id, c])), [allCategories])
  const accounts = useAllAccounts(userId ?? undefined)
  const accountById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const activeAccounts = useAccounts(userId ?? undefined)
  const [editingId, setEditingId] = useState<string | null>(null)

  // Closing the form puts focus back on the rule's Edit button, wherever the rule now sits.
  function closeEditor(id: string) {
    setEditingId(null)
    requestAnimationFrame(() => document.getElementById(`rule-edit-btn-${id}`)?.focus())
  }

  async function saveRule(r: RecurringRuleRow, payload: RecurringRuleUpdate) {
    if (!userId) return
    const changed = Object.keys(payload).some(k => ((r as Record<string, unknown>)[k] ?? null) !== payload[k])
    if (!changed) return closeEditor(r.id)
    // Undo writes back the old value of every field the save touched.
    const before: RecurringRuleUpdate = {}
    for (const k of Object.keys(payload)) before[k] = ((r as Record<string, unknown>)[k] ?? null) as string | number | null
    await applyLocalOp(await generateOp({
      entity_kind: 'recurring', entity_id: r.id, op_type: 'update', payload, user_id: userId,
    }))
    closeEditor(r.id)
    pushPullOnce({ userId }).catch(console.error)
    undo.push('Updated recurring rule', async () => {
      await applyLocalOp(await generateOp({
        entity_kind: 'recurring', entity_id: r.id, op_type: 'update', payload: before, user_id: userId,
      }))
      pushPullOnce({ userId }).catch(console.error)
    })
  }

  async function setActive(id: string, value: 0 | 1) {
    if (!userId) return
    const op = await generateOp({
      entity_kind: 'recurring', entity_id: id,
      op_type: 'update', payload: { is_active: value },
      user_id: userId,
    })
    await applyLocalOp(op)
    pushPullOnce({ userId }).catch(console.error)
  }

  async function deleteRule(id: string) {
    if (!userId) return
    const deleted = rules.find(r => r.id === id)
    const op = await generateOp({
      entity_kind: 'recurring', entity_id: id,
      op_type: 'delete', payload: {},
      user_id: userId,
    })
    await applyLocalOp(op)
    pushPullOnce({ userId }).catch(console.error)
    // Undo re-asserts one field with a newer clock, which clears the tombstone.
    undo.push('Deleted recurring rule', async () => {
      await applyLocalOp(await generateOp({
        entity_kind: 'recurring', entity_id: id,
        op_type: 'update', payload: { is_active: deleted?.is_active ?? 1 },
        user_id: userId,
      }))
      pushPullOnce({ userId }).catch(console.error)
    })
  }

  if (!userId) {
    return (
      <PageShell title="Recurring rules" back={BACK} description={DESCRIPTION}>
        <Skeleton className="h-40 w-full rounded-xl" role="status" aria-label="Loading" />
      </PageShell>
    )
  }

  // A rule that used up its end is "ended", not paused: resuming it would do nothing.
  const endedRules = rules.filter(r => ruleHasEnded(r))
  const activeRules = rules.filter(r => r.is_active && !ruleHasEnded(r))
  const pausedRules = rules.filter(r => !r.is_active && !ruleHasEnded(r))

  function renderRule(r: (typeof rules)[number]) {
    if (editingId === r.id) {
      return (
        <RecurringRuleForm
          key={r.id}
          rule={r}
          categories={categories}
          categoryById={categoryById}
          accounts={activeAccounts}
          accountById={accountById}
          tz={prefs.tz}
          onSave={payload => saveRule(r, payload)}
          onCancel={() => closeEditor(r.id)}
        />
      )
    }
    const cat = r.category_id ? categoryById.get(r.category_id) : undefined
    const periodText = `every ${r.interval_count > 1 ? `${r.interval_count} ` : ''}${PERIOD_NOUN[r.period]}${r.interval_count > 1 ? 's' : ''}`
    const isTransfer = !!(r.from_account_id && r.to_account_id)
    const fromName = isTransfer ? (accountById.get(r.from_account_id!)?.name ?? 'Unknown') : ''
    const toName = isTransfer ? (accountById.get(r.to_account_id!)?.name ?? 'Unknown') : ''
    const description = r.description?.trim()
    const title = description || cat?.name || (r.direction === 'out' ? 'Money out' : 'Money in')
    const label = isTransfer ? `transfer from ${fromName} to ${toName}` : title
    const ended = ruleHasEnded(r)
    const remaining = remainingPayments(r)
    const account = !isTransfer && r.account_id ? accountById.get(r.account_id) : undefined
    const metaParts = [
      isTransfer ? 'Transfer' : description && cat ? cat.name : null,
      account ? `${r.direction === 'out' ? 'from' : 'into'} ${account.name}` : null,
      !isTransfer && r.repays_loan_id ? `pays ${accountById.get(r.repays_loan_id)?.name ?? 'a loan'}${isLoan(accountById.get(r.repays_loan_id) ?? { type: 'asset' }) ? '' : ' (not a loan now)'}` : null,
      periodText,
      ended ? null : `next ${formatDay(r.next_due_at, prefs.tz)}`,
    ].filter(Boolean).join(', ')
    const endText = ended
      ? 'Ended'
      : remaining && remaining.last
        ? remaining.left === 1
          ? `Last payment on ${formatDay(remaining.last, prefs.tz)}`
          : `${remaining.left} payments left, the last on ${formatDay(remaining.last, prefs.tz)}`
        : null
    const meta = [metaParts.charAt(0).toUpperCase() + metaParts.slice(1), endText].filter(Boolean).join(' · ')
    const paused = !r.is_active || ended
    return (
      <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-b border-border py-3.5 lg:py-3">
        <div className="flex min-w-0 flex-1 basis-full items-start gap-3 lg:basis-60 lg:items-center lg:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {isTransfer ? (
              <p className={cn('flex min-w-0 items-center gap-1.5 text-[15px] font-semibold', paused && 'text-muted-foreground')}>
                <span className="truncate">{fromName}</span>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="sr-only">to</span>
                <span className="truncate">{toName}</span>
              </p>
            ) : (
              <p className={cn('truncate text-[15px] font-semibold', paused && 'text-muted-foreground')}>{title}</p>
            )}
            <p className="text-[13px] text-muted-foreground">{meta}</p>
          </div>
          <span
            className={cn(
              'shrink-0 text-right text-base font-semibold tabular-nums lg:min-w-24',
              paused ? 'text-muted-foreground' : !isTransfer && r.direction === 'in' ? 'text-income' : 'text-foreground',
            )}
          >
            {isTransfer ? '' : r.direction === 'out' ? '−' : '+'}{formatMinor(r.amount, r.currency)}
          </span>
        </div>
        <div className="flex gap-2">
          <Button id={`rule-edit-btn-${r.id}`} variant="outline" className="lg:w-[72px]" onClick={() => setEditingId(r.id)} aria-label={`Edit ${label}`}>
            Edit
          </Button>
          {!ended && (
            <Button variant="outline" className="lg:w-[92px]" onClick={() => setActive(r.id, r.is_active ? 0 : 1)} aria-label={`${r.is_active ? 'Pause' : 'Resume'} ${label}`}>
              {r.is_active ? 'Pause' : 'Resume'}
            </Button>
          )}
          <Button variant="destructive" onClick={() => deleteRule(r.id)} aria-label={`Delete ${label}`}>
            Delete
          </Button>
        </div>
      </li>
    )
  }

  function countLabel(n: number) {
    return `${n} ${n === 1 ? 'rule' : 'rules'}`
  }

  return (
    <PageShell title="Recurring rules" back={BACK} description={DESCRIPTION}>
      {rules.length === 0 ? (
        <Empty className="rounded-none border-y border-border px-0 py-6">
          <EmptyDescription>
            No recurring rules yet. Turn on &quot;Repeat this entry&quot; when you add an entry to create one.
          </EmptyDescription>
        </Empty>
      ) : (
        <>
          {activeRules.length > 0 && (
            <section aria-labelledby="recurring-active" className="flex flex-col">
              <div className="flex items-end justify-between gap-2 border-b border-border pb-2.5">
                <h2 id="recurring-active" className="text-[19px] font-bold tracking-[-0.02em] lg:text-[22px]">Active</h2>
                <span className="text-[13px] text-muted-foreground">{countLabel(activeRules.length)}</span>
              </div>
              <ul>{activeRules.map(renderRule)}</ul>
            </section>
          )}
          {pausedRules.length > 0 && (
            <section aria-labelledby="recurring-paused" className="flex flex-col">
              <div className="flex items-end justify-between gap-2 border-b border-border pb-2.5">
                <h2 id="recurring-paused" className="text-[19px] font-bold tracking-[-0.02em] lg:text-[22px]">Paused</h2>
                <span className="text-[13px] text-muted-foreground">{countLabel(pausedRules.length)}</span>
              </div>
              <ul>{pausedRules.map(renderRule)}</ul>
            </section>
          )}
          {endedRules.length > 0 && (
            <section aria-labelledby="recurring-ended" className="flex flex-col">
              <div className="flex items-end justify-between gap-2 border-b border-border pb-2.5">
                <h2 id="recurring-ended" className="text-[19px] font-bold tracking-[-0.02em] lg:text-[22px]">Ended</h2>
                <span className="text-[13px] text-muted-foreground">{countLabel(endedRules.length)}</span>
              </div>
              <ul>{endedRules.map(renderRule)}</ul>
            </section>
          )}
        </>
      )}
    </PageShell>
  )
}

type EndKind = RecurringRuleRow['end_condition_kind']

/** The fields a save writes, as one recurring `update` op payload. */
type RecurringRuleUpdate = Record<string, string | number | null>

const MAX_PAYMENTS = 999

type Field = 'amount' | 'left' | 'until' | 'hold'

/**
 * Edit one recurring rule in place: amount, description, and for a money rule
 * its category and account; for every rule, when it ends. Transfer rules keep
 * their accounts (they are edited from the transfers page).
 */
function RecurringRuleForm({
  rule, categories, categoryById, accounts, accountById, tz, onSave, onCancel,
}: {
  rule: RecurringRuleRow
  categories: CategoryRow[]
  categoryById: Map<string, CategoryRow>
  accounts: AccountRow[]
  accountById: Map<string, AccountRow>
  tz: string
  onSave: (payload: RecurringRuleUpdate) => void | Promise<void>
  onCancel: () => void
}) {
  const isTransfer = !!(rule.from_account_id && rule.to_account_id)
  const ended = ruleHasEnded(rule)
  // An ended rule that gets more payments restarts from its next date on or
  // after today, so the missed ones aren't all added at once, backdated.
  const [nextDue] = useState(() => (ended ? nextDueOnOrAfter(rule, new Date().toISOString()) : rule.next_due_at))
  const fromNext = { ...rule, next_due_at: nextDue }
  const remaining = remainingPayments(rule)
  const [amount, setAmount] = useState(formatMajor(rule.amount, rule.currency))
  const [description, setDescription] = useState(rule.description ?? '')
  const [categoryId, setCategoryId] = useState(rule.category_id ?? '')
  const [accountId, setAccountId] = useState(rule.account_id ?? '')
  const [loanId, setLoanId] = useState(rule.repays_loan_id ?? '')
  const [hold, setHold] = useState(rule.limit_hold ? editableAmount(rule.limit_hold, rule.currency) : '')
  const [endKind, setEndKind] = useState<EndKind>(rule.end_condition_kind)
  const [paymentsLeft, setPaymentsLeft] = useState(rule.end_condition_kind === 'count' && remaining && !ended ? String(remaining.left) : '')
  const [endDay, setEndDay] = useState(rule.end_condition_kind === 'until' && rule.end_until ? dayKeyer(tz)(rule.end_until) : '')
  const [error, setError] = useState<{ field: Field | null; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  const fid = `rule-edit-${rule.id}`
  const errId = `${fid}-err`
  const kind = rule.direction === 'in' ? 'income' : 'spend'
  const currentCat = rule.category_id ? categoryById.get(rule.category_id) : undefined
  const title = isTransfer ? 'transfer' : rule.description?.trim() || currentCat?.name || 'recurring rule'

  // Keep the rule's current category and account in the lists even if archived since.
  const categoryOptions = [
    ...categories.filter(c => c.kind === kind).map(c => ({ id: c.id, name: c.name })),
    ...(currentCat && !categories.some(c => c.id === currentCat.id) ? [{ id: currentCat.id, name: `${currentCat.name} (archived)` }] : []),
  ]
  const currentAcc = rule.account_id ? accountById.get(rule.account_id) : undefined
  const accountOptions = [
    ...accounts.map(a => ({ id: a.id, name: a.name })),
    ...(rule.account_id && !accounts.some(a => a.id === rule.account_id) ? [{ id: rule.account_id, name: `${currentAcc?.name ?? 'Account'} (archived)` }] : []),
  ]

  // A money-out rule can pay down a loan: its entries stay spending and lower what is left on it.
  const currentLoan = rule.repays_loan_id ? accountById.get(rule.repays_loan_id) : undefined
  const loanOptions = [
    ...accounts.filter(a => isLoan(a) && a.id !== accountId).map(a => ({ id: a.id, name: a.name })),
    ...(rule.repays_loan_id && !accounts.some(a => a.id === rule.repays_loan_id && isLoan(a))
      ? [{ id: rule.repays_loan_id, name: `${currentLoan?.name ?? 'Loan'} (${currentLoan && !currentLoan.is_archived ? 'not a loan now' : 'archived'})` }]
      : []),
  ]
  const offerLoan = !isTransfer && rule.direction === 'out' && (loanOptions.length > 0 || !!rule.repays_loan_id)
  // An instalment plan on a card can hold part of its credit limit until it ends.
  const onCard = accountById.get(accountId)
  const offerHold = !isTransfer && rule.direction === 'out' && !!onCard && isCard(onCard)

  function fail(field: Field | null, text: string) {
    setError({ field, text })
    if (field) document.getElementById(`${fid}-${field}`)?.focus()
  }
  const invalid = (field: Field) => (error?.field === field ? { 'aria-invalid': true, 'aria-describedby': errId } : {})

  async function save() {
    if (saving) return
    const amountMinor = parseAmountFor(amount, rule.currency)
    if (amountMinor === null || amountMinor <= 0) return fail('amount', 'Enter an amount above zero.')

    let end: { end_condition_kind: EndKind; end_count: number | null; end_until: string | null }
    if (endKind === 'count') {
      const n = Number(paymentsLeft)
      if (!Number.isInteger(n) || n < 1 || n > MAX_PAYMENTS) return fail('left', `Enter how many payments are left, from 1 to ${MAX_PAYMENTS}.`)
      end = endForPaymentsLeft(rule, n)
    } else if (endKind === 'until') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endDay)) return fail('until', 'Pick the date of the last payment.')
      end = { end_condition_kind: 'until', end_count: null, end_until: endUntilDay(endDay, tz) }
    } else {
      end = { end_condition_kind: 'never', end_count: null, end_until: null }
    }

    if (remainingPayments({ ...fromNext, ...end })?.left === 0) {
      return fail('until', `That's before the next payment on ${formatDay(nextDue, tz)}. Pick a later date.`)
    }

    const payload: RecurringRuleUpdate = {
      amount: amountMinor,
      description: description.trim() || null,
      ...end,
    }
    if (!isTransfer) {
      payload.category_id = categoryId || null
      payload.account_id = accountId || null
      // A loan can't pay itself down.
      if (offerLoan) payload.repays_loan_id = loanId && loanId !== accountId ? loanId : null
      if (offerHold) {
        const h = hold.trim() ? parseAmountFor(hold, rule.currency) : null
        if (hold.trim() && h === null) return fail('hold', 'Enter the amount it holds on the card’s limit, or leave it blank.')
        if (h !== (rule.limit_hold ?? null)) payload.limit_hold = h
      }
    }
    // A rule that had run out starts again from its next date; a paused one stays paused.
    if (ended) {
      payload.is_active = 1
      if (nextDue !== rule.next_due_at) payload.next_due_at = nextDue
    }
    setError(null)
    setSaving(true)
    try {
      await onSave(payload)
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="border-b border-border py-4">
      <form
        className="flex flex-col gap-4"
        aria-label={`Edit ${title}`}
        onSubmit={e => { e.preventDefault(); save() }}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }}
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <FormField label="Amount" htmlFor={`${fid}-amount`}>
            <Input id={`${fid}-amount`} value={amount} onChange={e => { setAmount(e.target.value); setError(null) }} inputMode="decimal" autoFocus {...invalid('amount')} />
          </FormField>
          <FormField label="Description" htmlFor={`${fid}-desc`}>
            <Input id={`${fid}-desc`} value={description} onChange={e => setDescription(e.target.value)} maxLength={120} placeholder="Rent" />
          </FormField>
          {!isTransfer && (
            <>
              <FormField label="Category" htmlFor={`${fid}-cat`}>
                <NativeSelect id={`${fid}-cat`} className={SELECT_CLASS} value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                  <NativeSelectOption value="">No category</NativeSelectOption>
                  {categoryOptions.map(c => <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>)}
                </NativeSelect>
              </FormField>
              <FormField
                label={rule.direction === 'out' ? 'Paid from' : 'Paid into'}
                htmlFor={`${fid}-acc`}
                hint="Each entry this rule adds moves this account's balance."
              >
                <NativeSelect id={`${fid}-acc`} className={SELECT_CLASS} value={accountId} onChange={e => setAccountId(e.target.value)}>
                  <NativeSelectOption value="">No account</NativeSelectOption>
                  {accountOptions.map(a => <NativeSelectOption key={a.id} value={a.id}>{a.name}</NativeSelectOption>)}
                </NativeSelect>
              </FormField>
              {offerHold && (
                <FormField label="Held on card limit" htmlFor={`${fid}-hold`} hint="Optional. What the card’s app shows as blocked for this plan; it stays held until the last payment.">
                  <Input id={`${fid}-hold`} value={hold} onChange={e => { setHold(e.target.value); setError(null) }} inputMode="decimal" placeholder="24,000" {...invalid('hold')} aria-describedby={error?.field === 'hold' ? `${fid}-hold-hint ${errId}` : `${fid}-hold-hint`} />
                </FormField>
              )}
              {offerLoan && (
                <FormField label="Pays down" htmlFor={`${fid}-loan`} hint="Each payment still counts as spending, and lowers what is left on the loan. Set Paid from too, so the bank goes down.">
                  <NativeSelect id={`${fid}-loan`} aria-describedby={`${fid}-loan-hint`} className={SELECT_CLASS} value={loanId} onChange={e => setLoanId(e.target.value)}>
                    <NativeSelectOption value="">No loan</NativeSelectOption>
                    {loanOptions.map(a => <NativeSelectOption key={a.id} value={a.id}>{a.name}</NativeSelectOption>)}
                  </NativeSelect>
                </FormField>
              )}
            </>
          )}
          <FormField label="Ends" htmlFor={`${fid}-end`}>
            <NativeSelect id={`${fid}-end`} className={SELECT_CLASS} value={endKind} onChange={e => { setEndKind(e.target.value as EndKind); setError(null) }}>
              <NativeSelectOption value="never">Never</NativeSelectOption>
              <NativeSelectOption value="count">After a number of payments</NativeSelectOption>
              <NativeSelectOption value="until">On a date</NativeSelectOption>
            </NativeSelect>
          </FormField>
          {endKind === 'count' && (
            <FormField label="Payments left" htmlFor={`${fid}-left`} hint={`Counting the next one, on ${formatDay(nextDue, tz)}.`}>
              <Input id={`${fid}-left`} value={paymentsLeft} onChange={e => { setPaymentsLeft(e.target.value); setError(null) }} inputMode="numeric" placeholder="4" {...invalid('left')} />
            </FormField>
          )}
          {endKind === 'until' && (
            <FormField label="Last payment on or before" htmlFor={`${fid}-until`} hint={`The next one is on ${formatDay(nextDue, tz)}.`}>
              <Input id={`${fid}-until`} type="date" value={endDay} onChange={e => { setEndDay(e.target.value); setError(null) }} {...invalid('until')} />
            </FormField>
          )}
        </div>
        {error && <p id={errId} role="alert" className="text-[13px] font-medium text-warning">{error.text}</p>}
        <div className="grid grid-cols-2 gap-2 lg:flex">
          <Button type="submit" disabled={saving}>Save</Button>
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </li>
  )
}
