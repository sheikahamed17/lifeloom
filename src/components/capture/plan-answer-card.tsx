'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useUndo } from '@/components/providers/undo-provider'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useFxRates } from '@/hooks/use-fx-rates'
import { db, type BudgetRow, type MoneyEntryRow } from '@/lib/dexie'
import { applyLocalOp, generateOp, pushPullOnce } from '@/lib/sync-client'
import { convertViaRates } from '@/lib/fx'
import { SUPPORTED_CURRENCIES } from '@/lib/op-schemas/money'
import { makeCategoryResolver } from '@/lib/category-resolve'
import { dayKeyer, makePeriodCalendar, salaryDays } from '@/lib/money-period'
import { runPlan, type AssistantPlanPayload, type PlanAccount, type PlanCategory, type PlanPerson, type PlanRun } from '@/lib/assistant-plan'
import { revertItems, writeItems, type PlanItem, type PlanWriteIO } from '@/lib/plan-write'
import type { ShareLike } from '@/lib/shares'

type Snapshot = {
  entries: MoneyEntryRow[]
  shares: ShareLike[]
  categories: PlanCategory[]
  accounts: PlanAccount[]
  budgets: BudgetRow[]
  people: PlanPerson[]
}

/** Plan writes go to Dexie as ordinary local ops, synced between chunks. */
function dexieIO(userId: string): PlanWriteIO {
  return {
    getEntry: id => db.money_entries.get(id),
    sharesOn: entryId => db.expense_shares.where('money_entry_id').equals(entryId).toArray(),
    getPerson: id => db.people.get(id),
    getCreated: c => c.kind === 'expense_share' ? db.expense_shares.get(c.entityId)
      : c.kind === 'task' ? db.tasks.get(c.entityId)
      : db.note_entries.get(c.entityId),
    write: async op => { await applyLocalOp(await generateOp({ ...op, user_id: userId })) },
    sync: async () => { await pushPullOnce({ userId }) },
  }
}

/**
 * Runs an assistant plan over the data on this device (spec:
 * docs/superpowers/specs/2026-11-23-lifeloom-assistant-plans-design.md).
 * The plan runs once over a snapshot as a dry run: a read-only plan just
 * answers; a plan with changes shows them first and writes only on "Do it",
 * with one Undo (on the card and in the toast) for the whole batch.
 */
export function PlanAnswerCard({ userId, plan, source, onDismiss }: {
  userId: string
  plan: AssistantPlanPayload
  /** How the request came in: tasks and notes the plan adds are marked with it. */
  source: 'voice' | 'manual'
  onDismiss: () => void
}) {
  const undo = useUndo()
  const titleId = useId()
  const { prefs } = useUserPrefs()
  const { rates, loading: ratesLoading } = useFxRates([...SUPPORTED_CURRENCIES])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [phase, setPhase] = useState<'ready' | 'applying' | 'applied' | 'undone'>('ready')
  const [result, setResult] = useState<{ run: PlanRun; note: string | null; written: number } | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const appliedRef = useRef<PlanItem[]>([])
  const revertedRef = useRef(false)

  // One snapshot, so the preview can't shift under the owner while they read it.
  useEffect(() => {
    let live = true
    Promise.all([
      db.money_entries.where('user_id').equals(userId).toArray(),
      db.expense_shares.where('user_id').equals(userId).toArray(),
      db.categories.where('user_id').equals(userId).toArray(),
      db.accounts.where('user_id').equals(userId).toArray(),
      db.budgets.where('user_id').equals(userId).toArray(),
      db.people.where('user_id').equals(userId).toArray(),
    ]).then(([entries, shares, categories, accounts, budgets, people]) => {
      if (live) setSnapshot({ entries, shares, categories, accounts, budgets, people })
    }).catch(err => console.error('plan snapshot', err))
    return () => { live = false }
  }, [userId])

  // Cached rates are enough to answer; don't wait on the network once some are known.
  const ratesReady = !ratesLoading || rates.length > 0
  const run = useMemo(() => {
    if (!snapshot || !ratesReady) return null
    const primary = prefs.primary_currency
    return runPlan(plan, {
      ...snapshot,
      primaryCurrency: primary,
      tz: prefs.tz,
      nowIso: new Date().toISOString(),
      source,
      // "This month" means the owner's money month (payday to payday when that setting is on).
      months: makePeriodCalendar(
        prefs.payday_month ? 'payday' : 'calendar',
        prefs.payday_month ? salaryDays(snapshot.entries, makeCategoryResolver(snapshot.categories.map(c => ({ id: c.id, name: c.name, icon: null, kind: c.kind }))), dayKeyer(prefs.tz)) : [],
      ),
      toPrimary: (amount, currency, at) => currency === primary
        ? amount
        : convertViaRates(amount, currency, primary, at, rates, prefs.fx_overrides ?? {})?.amount ?? 0,
    })
  }, [snapshot, ratesReady, plan, source, prefs.primary_currency, prefs.tz, prefs.payday_month, prefs.fx_overrides, rates])

  function focusHeading() {
    requestAnimationFrame(() => headingRef.current?.focus())
  }

  async function revert() {
    if (revertedRef.current || appliedRef.current.length === 0) return
    revertedRef.current = true
    await revertItems(dexieIO(userId), appliedRef.current)
    setPhase('undone')
    focusHeading()
  }

  async function apply() {
    if (!run || run.problems.length > 0 || phase !== 'ready') return
    setPhase('applying')
    // Entry updates first, then new records (a share needs its entry as updated).
    const changes: PlanItem[] = [
      ...run.writes.flatMap(w => w.changes.map(c => ({ type: 'change' as const, c }))),
      ...run.writes.flatMap(w => w.creates.map(c => ({ type: 'create' as const, c }))),
    ]
    const applied: PlanItem[] = []
    let outcome: Awaited<ReturnType<typeof writeItems>>
    try {
      outcome = await writeItems(dexieIO(userId), changes, applied)
    } catch (err) {
      console.error('apply plan', err)
      outcome = { skipped: 0, stopped: true }
    }
    appliedRef.current = applied
    const n = applied.length
    const label = outcome.stopped
      ? `Saved ${n} of ${changes.length} changes, then lost the connection`
      : run.writes.map(w => w.done).join(' · ')
    const note = outcome.stopped
      ? `Saved ${n} of ${changes.length} changes before the connection dropped. Undo puts those back; ask again once you’re online for the rest.`
      : outcome.skipped > 0
        ? `${outcome.skipped} ${outcome.skipped === 1 ? 'change was' : 'changes were'} left out because the data changed since the preview.`
        : null
    if (n > 0) undo.push(label, revert)
    setResult({ run, note, written: n })
    setPhase('applied')
    focusHeading()
  }

  const shown = result?.run ?? run
  const hasWrites = !!shown && shown.writes.length > 0
  const problems = shown?.problems ?? []
  const title = !shown ? 'Working it out'
    : problems.length > 0 ? 'I couldn’t do that'
    : phase === 'undone' ? 'Undone'
    : phase === 'applied' ? 'Done'
    : hasWrites ? 'Before I change anything'
    : 'Answer'
  const previewing = !!shown && problems.length === 0 && hasWrites && (phase === 'ready' || phase === 'applying')

  return (
    <section className="flex flex-col gap-3" role="group" aria-labelledby={titleId}>
      <div className="flex items-end justify-between gap-3 border-b border-border">
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="pb-2.5 text-[19px] font-bold tracking-[-0.02em] outline-none lg:text-[22px]">{title}</h2>
        {!previewing && (
          <Button
            variant="ghost"
            className="-mr-2 h-11 shrink-0 px-2 font-medium underline underline-offset-4 hover:bg-transparent"
            onClick={onDismiss}
            aria-label="Dismiss this answer"
          >
            Dismiss
          </Button>
        )}
      </div>

      {!shown && (
        <>
          <Skeleton className="h-16 w-full rounded-xl" aria-hidden />
          <p className="sr-only" role="status">Working it out</p>
        </>
      )}

      {problems.length > 0 && (
        <ul className="flex flex-col" aria-live="polite">
          {problems.map(p => <li key={p} className="border-b border-border py-3 text-[15px]">{p}</li>)}
        </ul>
      )}

      {previewing && (
        <>
          <ul className="flex flex-col">
            {shown.writes.map(w => (
              <li key={w.stepId} className="flex min-h-[56px] flex-col justify-center gap-0.5 border-b border-border py-2">
                <span className="text-[15px] font-semibold">{w.label}</span>
                <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{w.detail}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-muted-foreground">Nothing changes until you tap Do it, and one Undo puts it all back.</p>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onDismiss} aria-disabled={phase === 'applying'}>Cancel</Button>
            <Button className="flex-[2]" onClick={apply} aria-disabled={phase === 'applying'} aria-busy={phase === 'applying'}>
              {phase === 'applying' ? 'Saving…' : 'Do it'}
            </Button>
          </div>
        </>
      )}

      {shown && problems.length === 0 && !previewing && (
        <div aria-live="polite" className="flex flex-col gap-2">
          {phase === 'undone'
            ? <p className="text-[17px] leading-snug">Put everything back the way it was.</p>
            : shown.reply && <p className="text-[17px] leading-snug">{shown.reply}</p>}
          {result?.note && phase === 'applied' && <p className="text-[13px] text-muted-foreground">{result.note}</p>}
          {phase === 'applied' && (result?.written ?? 0) > 0 && (
            <Button variant="link" className="self-start px-0" onClick={() => void revert()}>Undo all of it</Button>
          )}
        </div>
      )}
    </section>
  )
}
