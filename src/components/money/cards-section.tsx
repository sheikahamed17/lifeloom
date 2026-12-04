'use client'

import { formatDay, formatLocalDate } from '@/lib/format'
import { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { HEAD_LINK, SectionHeading } from '@/components/money/section-heading'
import { useUndo } from '@/components/providers/undo-provider'
import { useAccounts } from '@/hooks/use-accounts'
import { useCategories } from '@/hooks/use-categories'
import { useAllCategories } from '@/hooks/use-all-categories'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useExpenseShares } from '@/hooks/use-expense-shares'
import { useRecurringRules } from '@/hooks/use-recurring-rules'
import { withSettlements } from '@/lib/shares'
import { useTransfers } from '@/hooks/use-transfers'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useMoneyMonths } from '@/hooks/use-money-months'
import { useFxRates } from '@/hooks/use-fx-rates'
import { convertViaRates } from '@/lib/fx'
import { currencySymbol, formatMinor, parseAmountFor } from '@/lib/currency'
import { SUPPORTED_CURRENCIES } from '@/lib/op-schemas/money'
import { cardSummary } from '@/lib/card-summary'
import { EMI_CATEGORY, instalmentPlans, isCard, limitGroups, loanIdsOf, instalmentRulePayload, isLoan, loanSummary } from '@/lib/loans'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import { cn } from '@/lib/utils'
import type { AccountLike } from '@/lib/accounts'
import type { AccountRow, CategoryRow, MoneyEntryRow } from '@/lib/dexie'

type Props = { userId: string }

const META = 'text-[13px] text-muted-foreground'
const MAX_PAYMENTS = 999

// "Cards & debts": one row per liability account. A card shows what's owed now,
// this month's spend on it, its last payment and its instalment plans (with a
// form to add one); a loan shows what's left, the payments left and when it ends.
// Renders nothing when there are no liability accounts.
export function CardsSection({ userId }: Props) {
  const headingId = useId()
  const accounts = useAccounts(userId)
  const entriesRaw = useMoneyEntries(userId)
  const shares = useExpenseShares(userId)
  const entries = useMemo(() => withSettlements(entriesRaw, shares, loanIdsOf(accounts)), [entriesRaw, shares, accounts])
  const transfers = useTransfers(userId)
  const rules = useRecurringRules(userId)
  const categories = useCategories(userId)
  const allCategories = useAllCategories(userId)
  const { prefs } = useUserPrefs()
  const { rates } = useFxRates([...SUPPORTED_CURRENCIES])
  const now = useMemo(() => new Date().toISOString(), [])
  const months = useMoneyMonths(userId)
  const [adding, setAdding] = useState<string | null>(null)

  const liabilities = useMemo(() => accounts.filter(a => a.type === 'liability'), [accounts])

  const toAcct = useMemo(
    () => (entry: MoneyEntryRow, acct: AccountLike) =>
      entry.currency === acct.currency
        ? entry.amount
        : convertViaRates(entry.amount, entry.currency, acct.currency, entry.occurred_at, rates, prefs.fx_overrides ?? {})?.amount ?? 0,
    [rates, prefs.fx_overrides],
  )

  const rows = useMemo(
    () => liabilities.map(acct => {
      const conv = (e: MoneyEntryRow) => toAcct(e, acct)
      return isLoan(acct)
        ? { acct, loan: loanSummary(acct, entries, transfers, rules, conv) }
        : { acct, card: cardSummary(acct, entries, transfers, now, prefs.tz, conv, 5, months.periodOf), plans: instalmentPlans(rules, acct.id) }
    }),
    [liabilities, entries, transfers, rules, now, prefs.tz, toAcct, months.periodOf],
  )

  // Credit limits: one group per card that carries a limit, with the cards sharing it.
  const groups = limitGroups(
    liabilities.filter(isCard),
    new Map(rows.flatMap(r => (r.card ? [[r.acct.id, r.card.owed] as const] : []))),
    rules,
  )
  const groupOf = new Map(groups.flatMap(g => g.cardIds.map(id => [id, g] as const)))
  const nameOf = new Map(liabilities.map(a => [a.id, a.name]))

  if (liabilities.length === 0) return null

  const fmtIn = (amt: number, cur: string) =>
    `${currencySymbol(cur)}${(amt / (cur === 'JPY' ? 1 : 100)).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
  const monthYear = (iso: string) => formatLocalDate(iso, prefs.tz, { month: 'short', year: 'numeric' })

  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <SectionHeading id={headingId}>Cards &amp; debts</SectionHeading>
      <ul className="flex flex-col">
        {rows.map(row => {
          const { acct } = row
          if (row.loan) {
            const l = row.loan
            const facts = l.paidOff
              ? ['Paid off']
              : [
                  l.paymentsLeft !== null ? `${l.paymentsLeft} ${l.paymentsLeft === 1 ? 'payment' : 'payments'} left` : null,
                  // Only say it ends when the scheduled EMIs actually cover what is left.
                  l.lastDue ? `${l.coversOwed ? 'ends' : 'last scheduled EMI'} ${monthYear(l.lastDue)}` : null,
                  l.monthly ? `${fmtIn(l.monthly, acct.currency)} a month` : null,
                ].filter(Boolean)
            return (
              <li key={acct.id} className="flex min-h-15 items-center gap-4 border-b border-border py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-medium">{acct.name}</span>
                  {facts.length > 0 && <span className={META}>{facts.join(' · ')}</span>}
                  {l.paymentsLeft === null && !l.paidOff && (
                    l.hasRule
                      ? <Link href="/settings/recurring" className={cn(HEAD_LINK, 'self-start')}>Set when its EMI ends in Recurring</Link>
                      : <span className={META}>Add its EMI as a repeating entry, then link it in <Link href="/settings/recurring" className={HEAD_LINK}>Recurring</Link>.</span>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="text-xs text-muted-foreground">{l.paidOff ? 'Nothing left' : 'Left to pay'}</span>
                  <span className="text-[15px] font-semibold">{fmtIn(Math.max(0, l.owed), acct.currency)}</span>
                </div>
              </li>
            )
          }
          const s = row.card!
          const plans = row.plans!
          return (
            <li key={acct.id} className="flex flex-col border-b border-border py-3">
              <div className="flex min-h-15 items-center gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-medium">{acct.name}</span>
                  <span className={META}>
                    This month <span className="tabular-nums">{fmtIn(s.monthSpend, acct.currency)}</span>
                  </span>
                  {s.recentPayments.length > 0 && (
                    <span className={META}>
                      Last payment {fmtIn(s.recentPayments[0].amount, acct.currency)} on {formatDay(s.recentPayments[0].occurred_at, prefs.tz)}
                    </span>
                  )}
                  {(() => {
                    const g = groupOf.get(acct.id)
                    if (!g) return null
                    if (g.holderId !== acct.id) return <span className={META}>Shares {nameOf.get(g.holderId) ?? 'another card'}’s limit</span>
                    const others = g.cardIds.filter(id => id !== acct.id).map(id => nameOf.get(id)).filter(Boolean)
                    return (
                      <span className={cn(META, g.available < 0 && 'font-medium text-warning')}>
                        {[
                          g.available < 0
                            ? `Over the ${fmtIn(g.limit, acct.currency)} limit by ${fmtIn(-g.available, acct.currency)}`
                            : `${fmtIn(g.available, acct.currency)} of ${fmtIn(g.limit, acct.currency)} available`,
                          others.length ? `shared with ${others.join(', ')}` : null,
                          g.held > 0 ? `${fmtIn(g.held, acct.currency)} held by EMIs` : null,
                        ].filter(Boolean).join(' · ')}
                      </span>
                    )
                  })()}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="text-xs text-muted-foreground">You owe</span>
                  <span className="text-[15px] font-semibold tabular-nums">{fmtIn(s.owed, acct.currency)}</span>
                </div>
                <Link href="/settings/transfers" className={HEAD_LINK}>Pay it off</Link>
              </div>
              {plans.length > 0 && (
                <ul aria-label={`Instalment plans on ${acct.name}`} className="flex flex-col pt-1">
                  {plans.map(p => (
                    <li key={p.rule.id} className={META}>
                      {p.rule.description || 'Instalment plan'} · {formatMinor(p.rule.amount, p.rule.currency)} a month · {p.left} left, the last on {formatDay(p.lastDue, prefs.tz)}{p.rule.limit_hold ? ` · holds ${formatMinor(p.rule.limit_hold, p.rule.currency)} of the limit` : ''}{p.paused ? ' · paused' : ''}
                    </li>
                  ))}
                </ul>
              )}
              {adding === acct.id ? (
                <InstalmentForm
                  userId={userId}
                  card={acct}
                  categories={categories}
                  allCategories={allCategories}
                  tz={prefs.tz}
                  onDone={() => {
                    setAdding(null)
                    requestAnimationFrame(() => document.getElementById(`add-plan-${acct.id}`)?.focus())
                  }}
                />
              ) : adding === null && (
                <Button id={`add-plan-${acct.id}`} variant="link" className="h-11 self-start px-0" onClick={() => setAdding(acct.id)}>
                  Add an instalment plan
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

type Field = 'name' | 'amount' | 'day' | 'left' | 'hold'

/**
 * A purchase the card issuer turned into monthly instalments (a card EMI). Saving
 * makes a monthly rule on the card that ends after the payments left: each
 * instalment is spending on the card, filed under EMIs, and the card's bill
 * payment settles it like any other spend.
 */
function InstalmentForm({ userId, card, categories, allCategories, tz, onDone }: {
  userId: string
  card: AccountRow
  categories: CategoryRow[]
  allCategories: CategoryRow[]
  tz: string
  onDone: () => void
}) {
  const undo = useUndo()
  const fid = `plan-${card.id}`
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState('')
  const [left, setLeft] = useState('')
  const [hold, setHold] = useState('')
  const [error, setError] = useState<{ field: Field; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  function fail(field: Field, text: string) {
    setError({ field, text })
    document.getElementById(`${fid}-${field}`)?.focus()
  }
  const invalid = (field: Field) => (error?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${fid}-err` } : {})
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setError(null) }

  async function save() {
    if (saving) return
    if (!name.trim()) return fail('name', 'Name what you bought.')
    const minor = parseAmountFor(amount, card.currency)
    if (minor === null || minor <= 0) return fail('amount', 'Enter the monthly amount.')
    const d = Number(day)
    if (!Number.isInteger(d) || d < 1 || d > 31) return fail('day', 'Enter the day of the month it is charged, from 1 to 31.')
    const n = Number(left)
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAYMENTS) return fail('left', `Enter how many payments are left, from 1 to ${MAX_PAYMENTS}.`)
    const limitHold = hold.trim() ? parseAmountFor(hold, card.currency) : null
    if (limitHold === null && hold.trim()) return fail('hold', 'Enter the amount it holds on your limit, or leave it blank.')
    setSaving(true)
    try {
      // Filed under EMIs, made the first time it's needed.
      const isEmi = (c: CategoryRow) => c.kind === 'spend' && !c.deleted_at && c.name.trim().toLowerCase() === EMI_CATEGORY.toLowerCase()
      let categoryId = categories.find(isEmi)?.id ?? null
      const archivedEmi = categoryId ? undefined : allCategories.find(isEmi)
      if (archivedEmi) {
        categoryId = archivedEmi.id
        await applyLocalOp(await generateOp({ entity_kind: 'category', entity_id: archivedEmi.id, op_type: 'update', payload: { is_archived: 0 }, user_id: userId }))
      }
      if (!categoryId) {
        categoryId = crypto.randomUUID()
        const sortOrder = categories.filter(c => c.kind === 'spend').length
        await applyLocalOp(await generateOp({
          entity_kind: 'category', entity_id: categoryId, op_type: 'create',
          payload: { name: EMI_CATEGORY, kind: 'spend', sort_order: sortOrder, icon: null }, user_id: userId,
        }))
      }
      const ruleId = crypto.randomUUID()
      await applyLocalOp(await generateOp({
        entity_kind: 'recurring', entity_id: ruleId, op_type: 'create',
        payload: instalmentRulePayload({ name, amount: minor, day: d, paymentsLeft: n, card, categoryId, limitHold }, new Date().toISOString(), tz),
        user_id: userId,
      }))
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
      undo.push(`Added ${name.trim()} to ${card.name}: ${formatMinor(minor, card.currency)} a month, ${n} ${n === 1 ? 'payment' : 'payments'}`, async () => {
        await applyLocalOp(await generateOp({ entity_kind: 'recurring', entity_id: ruleId, op_type: 'delete', payload: {}, user_id: userId }))
        pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
      onDone()
    } catch (err) {
      console.error('add instalment plan', err)
      undo.push('Couldn’t save the instalment plan. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      aria-label={`Add an instalment plan to ${card.name}`}
      className="flex flex-col gap-4 pt-3"
      onSubmit={e => { e.preventDefault(); void save() }}
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onDone() } }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${fid}-name`} className="text-[13px] font-semibold text-muted-foreground">What you bought</Label>
          <Input id={`${fid}-name`} value={name} onChange={edit(setName)} maxLength={120} placeholder="Headphones" autoFocus {...invalid('name')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-amount`} className="text-[13px] font-semibold text-muted-foreground">Each month ({currencySymbol(card.currency)})</Label>
          <Input id={`${fid}-amount`} value={amount} onChange={edit(setAmount)} inputMode="decimal" placeholder="2,000" {...invalid('amount')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-day`} className="text-[13px] font-semibold text-muted-foreground">Charged on day</Label>
          <Input id={`${fid}-day`} value={day} onChange={edit(setDay)} inputMode="numeric" placeholder="13" {...invalid('day')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-left`} className="text-[13px] font-semibold text-muted-foreground">Payments left</Label>
          <Input id={`${fid}-left`} value={left} onChange={edit(setLeft)} inputMode="numeric" placeholder="5" {...invalid('left')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-hold`} className="text-[13px] font-semibold text-muted-foreground">Held on limit ({currencySymbol(card.currency)})</Label>
          <Input id={`${fid}-hold`} value={hold} onChange={edit(setHold)} inputMode="decimal" placeholder="24,000" {...invalid('hold')} aria-describedby={error?.field === 'hold' ? `${fid}-hold-hint ${fid}-err` : `${fid}-hold-hint`} />
          <p id={`${fid}-hold-hint`} className={META}>Optional. What your card’s app shows as blocked for it; it stays held until the last payment.</p>
        </div>
      </div>
      <p className={META}>Each instalment counts as spending on this card, under {EMI_CATEGORY}, starting with the next one. Paying the card’s bill settles it. If the full price was also recorded as a purchase on this card, delete that entry, or it counts twice.</p>
      {error && <p id={`${fid}-err`} role="alert" className="text-[13px] font-medium text-warning">{error.text}</p>}
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button type="submit" disabled={saving}>Add plan</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}
