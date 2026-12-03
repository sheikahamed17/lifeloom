'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { AttentionRow } from '@/components/shared/attention-row'
import { CategoryPicker } from '@/components/money/category-picker'
import { EntryTimestamp } from '@/components/money/entry-timestamp'
import { FOOT_LINK, SectionHeading } from '@/components/money/section-heading'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useMoneyRowActions, type RepaymentPick } from '@/hooks/use-money-row-actions'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { usePeople } from '@/hooks/use-people'
import { useAllPeople } from '@/hooks/use-all-people'
import { useExpenseShares } from '@/hooks/use-expense-shares'
import { useAllCategories } from '@/hooks/use-all-categories'
import { categorySuggester, fileAllLabel, fileAllText, merchantKey, reviewRows, type ReviewRow } from '@/lib/category-suggest'
import { ruleCategory } from '@/lib/category-rules'
import { amountInputText, checkPaidFor, type PaidForProblem } from '@/lib/paid-for'
import { matchNames, suggestPayer } from '@/lib/people-match'
import { owedByPerson, owesAndHolds, recordedTwin } from '@/lib/shares'
import type { ShareDraftRow } from '@/lib/share-edit'
import { reviewQueue, type ReviewItem } from '@/lib/review-queue'
import { isCard } from '@/lib/loans'
import { currencySymbol, formatMinor } from '@/lib/currency'
import { formatLocalDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AccountRow, CategoryRow, MoneyEntryRow, PersonRow } from '@/lib/dexie'

const SHOWN = 4

type Pick = {
  category: { id: string; name: string } | null
  account: AccountRow | null
  paidFor: ShareDraftRow[]
  /** Set → this entry is a repayment with that person (money in from them, or theirs given back). */
  repayment: RepaymentPick | null
  /** "Always file <merchant> under <category>": the rule is turned on with the category. */
  always?: boolean
  /** Set → this spend paid that card's bill (not spending; lowers what the card owes). */
  cardPayment?: AccountRow | null
}

/** Someone you hold money for, in one currency (they paid you before you spent it). */
type Holder = { personId: string; name: string; amount: number }

/**
 * "Needs you": email and SMS imports that still want a category or an account,
 * at the top of Money home (owner decision, 13 Nov 2026). Each one is a white
 * attention row with a single action; choosing opens its review below the row.
 * Renders nothing when clear.
 *
 * When the owner's last filings at the same merchant agree, the row offers that
 * category to confirm in one tap ("File as Groceries"), and several such
 * entries at one merchant share one row ("File all 5 as Groceries"). It is
 * only ever offered; nothing is filed until the owner confirms.
 *
 * Choosing a category can also turn on a rule, "Always file INDBAZAAR under
 * Groceries": the other entries waiting at that merchant are filed with it, and
 * new alerts from it are filed as they arrive (src/lib/category-rules.ts).
 */
export function ReviewQueue({ userId, focusId }: { userId: string; focusId?: string | null }) {
  const entries = useMoneyEntries(userId)
  const { setCategory, fileUnder, alwaysFile, linkCard, paidFor, markRepayment, markCardPayment, activeAccounts } = useMoneyRowActions(userId)
  const items = useMemo(() => reviewQueue(entries, activeAccounts.length), [entries, activeAccounts.length])
  const shares = useExpenseShares(userId)
  const people = usePeople(userId)
  const allPeople = useAllPeople(userId)
  const allCategories = useAllCategories(userId)
  const suggest = useMemo(() => categorySuggester(entries, allCategories), [entries, allCategories])
  // Groups of entries at one merchant the owner chose to go through one by one.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  // A credit that looks like someone paying you back is asked about on its own.
  const keepApart = useMemo(() => ({ entry: e }: ReviewItem) =>
    e.direction === 'in' && (!!suggestPayer(e.merchant, people) || !!recordedTwin(e, entries)), [people, entries])
  const rows = useMemo(() => reviewRows(items, suggest, keepApart, expanded), [items, suggest, keepApart, expanded])
  // The entries shown one by one, in order: "Save and show the next one" walks these.
  const itemOrder = useMemo(() => rows.flatMap(r => r.kind === 'item' ? [r.item] : []), [rows])
  const rowIndexOf = (id: string) => rows.findIndex(r => r.kind === 'item' ? r.item.entry.id === id : r.items.some(i => i.entry.id === id))
  const sharedEntryIds = useMemo(() => new Set(shares.map(s => s.money_entry_id)), [shares])
  // Who you hold money for, per currency: their money going back out is "giving it back".
  const holders = useMemo(() => {
    const map = new Map<string, Holder[]>()
    for (const row of owedByPerson(entries, shares, allPeople)) {
      for (const [currency, amount] of owesAndHolds(row).holds) {
        map.set(currency, [...(map.get(currency) ?? []), { personId: row.personId, name: row.name, amount }])
      }
    }
    return map
  }, [entries, shares, allPeople])
  const [open, setOpen] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [handledFocus, setHandledFocus] = useState<string | null>(null)

  // Push deep-link (/app?categorize=<id>): open that entry's review once and bring it into view.
  if (focusId && focusId !== handledFocus && items.some(i => i.entry.id === focusId)) {
    setHandledFocus(focusId)
    setOpen(focusId)
    const group = rows.find(r => r.kind === 'group' && r.items.some(i => i.entry.id === focusId))
    if (group?.kind === 'group') setExpanded(prev => new Set(prev).add(group.key))
    if (rowIndexOf(focusId) >= SHOWN) setShowAll(true)
  }
  useEffect(() => {
    if (!handledFocus) return
    requestAnimationFrame(() => document.getElementById(`review-${handledFocus}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }, [handledFocus])

  if (items.length === 0) return null
  const shown = rows.slice(0, SHOWN)
  const extra = rows.slice(SHOWN)

  // A filed row unmounts: move focus to the row before it, or the one after.
  function focusNear(index: number) {
    const near = rows[index - 1] ?? rows[index + 1]
    if (!near) return
    requestAnimationFrame(() => document.getElementById(rowDomId(near))?.querySelector<HTMLElement>('button')?.focus())
  }
  async function confirm(index: number, list: ReviewItem[], category: CategoryRow) {
    focusNear(index)
    await fileUnder(list.map(i => i.entry), category.id, category.name)
  }

  // Save what was chosen, then move on to the next entry in the queue (if any).
  // An entry that still needs something (say, only "paid for" was saved and it
  // has no category yet) stays open instead of being skipped past.
  async function save(item: ReviewItem, pick: Pick) {
    const merchant = item.entry.merchant
    const always = pick.always && pick.category && merchant ? pick.category : null
    // With a rule, the other entries waiting at that merchant are filed too.
    const alsoFiled = always ? sameMerchant(item) : []
    const skip = new Set(alsoFiled.map(i => i.entry.id))
    const index = itemOrder.findIndex(i => i.entry.id === item.entry.id)
    const next = itemOrder.slice(index + 1).find(i => !skip.has(i.entry.id))?.entry.id ?? null
    if (resolves(item, pick)) {
      setOpen(next)
      if (next && rowIndexOf(next) >= SHOWN) setShowAll(true)
    }
    if (pick.cardPayment) await markCardPayment(item.entry, pick.cardPayment)
    else if (pick.repayment) await markRepayment(item.entry, pick.repayment)
    else if (always && merchant) await alwaysFile([item.entry, ...alsoFiled.map(i => i.entry)], merchant, always.id, always.name)
    else if (pick.category) await setCategory(item.entry, pick.category.id, pick.category.name)
    if (pick.account && item.cardLast4) await linkCard(item.entry, item.cardLast4, pick.account)
    if (pick.paidFor.length > 0) await paidFor(item.entry, pick.paidFor)
  }

  // The other entries waiting at `item`'s merchant that only a category would settle
  // (one whose card has no account yet is left to be asked about on its own).
  function sameMerchant(item: ReviewItem): ReviewItem[] {
    const key = merchantKey(item.entry.merchant)
    return items.filter(i => i.entry.id !== item.entry.id && i.needsCategory && !i.cardLast4 && !keepApart(i)
      && i.entry.direction === item.entry.direction && merchantKey(i.entry.merchant) === key)
  }

  const renderRow = (row: ReviewRow, index: number) => {
    if (row.kind === 'group') return renderGroup(row, index)
    const { item, suggestion } = row
    const { entry: e, needsCategory, cardLast4 } = item
    const isOpen = open === e.id
    const title = e.description || e.merchant || 'Imported entry'
    // A credit that duplicates a repayment you recorded by hand is that person's, first.
    const found = e.direction === 'in' ? recordedTwin(e, entries) : null
    const twin = found && people.some(p => p.id === found.settles_person_id) ? found : null
    const suggested = twin?.settles_person_id
      ? { personId: twin.settles_person_id }
      : e.direction === 'in' ? suggestPayer(e.merchant, people) : null
    const suggestedName = suggested ? people.find(p => p.id === suggested.personId)?.name : undefined
    const need = twin && suggestedName
      ? `The ${formatMinor(e.amount, e.currency)} from ${suggestedName} you recorded?`
      : suggestedName
      ? `${suggestedName} paying you back?`
      : needsCategory
        ? cardLast4 ? 'No category or account yet.' : suggestion ? `Usually ${suggestion.name}.` : 'No category yet.'
        : `Card •${cardLast4} has no account yet.`
    const others = isOpen && merchantKey(e.merchant) ? sameMerchant(item) : []
    const later = isOpen ? itemOrder.slice(itemOrder.findIndex(i => i.entry.id === e.id) + 1) : []
    // One tap files it when a category is all it needs and nothing else is being asked.
    const quick = suggestion && !cardLast4 && !suggestedName && !isOpen ? suggestion : null
    return (
      <li key={e.id} id={`review-${e.id}`} className={cn('rounded-2xl', isOpen && 'bg-card')}>
        <AttentionRow
          title={title}
          detail={<>{e.source === 'sms' ? 'From SMS' : 'From email'}, <EntryTimestamp occurredAt={e.occurred_at} className="tabular-nums" />. {need}</>}
          value={e.direction === 'in'
            ? <span className="text-income">+{formatMinor(e.amount, e.currency)}</span>
            : formatMinor(e.amount, e.currency)}
          action={
            <div className="flex items-center gap-1">
              <Button
                variant={quick ? 'link' : 'outline'}
                aria-expanded={isOpen}
                aria-controls={isOpen ? `review-panel-${e.id}` : undefined}
                aria-label={isOpen ? `Close ${title}` : quick ? `Choose another category for ${title}` : `Choose for ${title}`}
                onClick={() => setOpen(isOpen ? null : e.id)}
              >
                {isOpen ? 'Close' : quick ? 'Other' : 'Choose'}
              </Button>
              {quick && (
                <Button variant="outline" aria-label={`File ${title} under ${quick.name}`} onClick={() => void confirm(index, [item], quick)}>
                  File as {quick.name}
                </Button>
              )}
            </div>
          }
        />
        {isOpen && (
          <ReviewEditor
            key={e.id}
            userId={userId}
            item={item}
            accounts={activeAccounts}
            people={people}
            suggestedId={suggested?.personId ?? null}
            suggestedCategory={suggestion}
            othersWaiting={others.length}
            currentRule={isOpen ? ruleCategory(e.merchant, e.direction, allCategories) : null}
            twin={twin?.settles_person_id ? twin : null}
            holders={e.direction === 'out' && !sharedEntryIds.has(e.id) ? (holders.get(e.currency) ?? []) : []}
            hasNext={later.length > 0}
            hasNextBesidesOthers={later.some(i => !others.includes(i))}
            canPayFor={e.direction === 'out' && !sharedEntryIds.has(e.id)}
            onSave={pick => void save(item, pick)}
            onClose={() => setOpen(null)}
          />
        )}
      </li>
    )
  }

  // Several entries at one merchant that share a suggestion: one row, one tap for all.
  const renderGroup = (row: Extract<ReviewRow, { kind: 'group' }>, index: number) => {
    const { items: list, suggestion } = row
    const first = list[0].entry
    const title = first.merchant || first.description || 'Imported entries'
    const total = new Set(list.map(i => i.entry.currency)).size === 1
      ? list.reduce((sum, i) => sum + i.entry.amount, 0)
      : null
    return (
      <li key={row.key} id={rowDomId(row)} className="rounded-2xl">
        <AttentionRow
          title={title}
          detail={`${list.length} entries waiting. Usually ${suggestion.name}.`}
          value={total === null ? undefined : first.direction === 'in'
            ? <span className="text-income">+{formatMinor(total, first.currency)}</span>
            : formatMinor(total, first.currency)}
          action={
            // Wraps at phone widths: the two actions side by side overflowed a 320 px screen.
            <div className="flex max-w-full flex-wrap items-center gap-1">
              <Button
                variant="link"
                aria-label={`Go through the ${list.length} ${title} entries one by one`}
                onClick={() => {
                  setExpanded(prev => new Set(prev).add(row.key))
                  requestAnimationFrame(() => document.getElementById(`review-${first.id}`)?.querySelector<HTMLElement>('button')?.focus())
                }}
              >
                One by one
              </Button>
              <Button
                variant="outline"
                className="h-auto min-h-11 max-w-full shrink whitespace-normal py-2 text-left"
                aria-label={fileAllLabel(list.length, suggestion.name, title)}
                onClick={() => void confirm(index, list, suggestion)}
              >
                {fileAllText(list.length, suggestion.name)}
              </Button>
            </div>
          }
        />
      </li>
    )
  }

  return (
    <section aria-labelledby="needs-you-heading" className="flex flex-col">
      <SectionHeading
        id="needs-you-heading"
        ruled={false}
        aside={<p className="shrink-0 text-[13px] font-semibold text-warning lg:text-sm">{items.length} open</p>}
      >
        Needs you
      </SectionHeading>
      <Collapsible open={showAll} onOpenChange={setShowAll} className="flex flex-col">
        <ul className="flex flex-col gap-2 pt-2">
          {shown.map((r, i) => renderRow(r, i))}
        </ul>
        {extra.length > 0 && (
          <CollapsibleContent>
            <ul className="flex flex-col gap-2 pt-2">
              {extra.map((r, i) => renderRow(r, SHOWN + i))}
            </ul>
          </CollapsibleContent>
        )}
        {rows.length > SHOWN && (
          <CollapsibleTrigger className={cn(FOOT_LINK, 'mt-1')}>
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
          </CollapsibleTrigger>
        )}
      </Collapsible>
    </section>
  )
}

/** The DOM id of a row's <li>, for scrolling and moving focus. */
function rowDomId(row: ReviewRow): string {
  return row.kind === 'item' ? `review-${row.item.entry.id}` : `review-group-${row.key}`
}

const NEW_PERSON = '__new__'
const NOT_REPAYMENT = '__income__'

/** True when `pick` settles everything `item` was in the queue for (a repayment or card payment needs no category). */
function resolves(item: ReviewItem, pick: Pick): boolean {
  return (!item.needsCategory || !!pick.category || !!pick.repayment || !!pick.cardPayment) && (!item.cardLast4 || !!pick.account)
}

type Problem = PaidForProblem | 'who' | 'payer' | 'card'

/** The one line under a person section saying why Save is waiting. */
function problemHint(problem: Problem, spent: string): string {
  switch (problem) {
    case 'who': return 'Pick who will pay you back, or choose “Not for someone”.'
    case 'payer': return 'Pick who it’s from, or “No, it’s income”.'
    case 'card': return 'Pick the card this paid.'
    case 'name': return 'Type their name.'
    case 'amount': return 'Type how much they’ll pay back.'
    case 'too-much': return `That’s more than the ${spent} you spent.`
  }
}
const LEGEND = 'mb-0 w-full border-b border-border pb-2.5 text-[17px] font-bold tracking-[-0.02em]'
const RADIO_ROW = 'min-h-13 gap-3 border-b border-border px-1 text-[15px] tracking-normal text-foreground'

/** One ruled radio row: a label, and an optional quieter detail after it. */
function RadioRow({ value, selected, label, detail }: { value: string; selected: boolean; label: string; detail?: string }) {
  return (
    <Label className={cn(RADIO_ROW, 'py-2', selected ? 'font-semibold' : 'font-medium')}>
      <RadioGroupItem value={value} className="size-5 border-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{label}</span>
        {detail && <span className="break-words text-[13px] font-normal text-muted-foreground">{detail}</span>}
      </span>
    </Label>
  )
}

/**
 * Reviewing one imported entry: the facts, then a radio-style list for each thing it
 * still needs, one primary action and one text action. Nothing is saved until Save.
 *
 * Money in can be someone paying you back (suggested when the sender matches one
 * of your people, never assumed); a spend can be paid for someone, or someone's
 * money you're giving back. A repayment needs no category.
 */
function ReviewEditor({ userId, item, accounts, people, suggestedId, suggestedCategory, othersWaiting, currentRule, twin, holders, hasNext, hasNextBesidesOthers, canPayFor, onSave, onClose }: {
  userId: string
  item: ReviewItem
  accounts: AccountRow[]
  people: PersonRow[]
  /** The person a credit's sender matches, if any (money in only). */
  suggestedId: string | null
  /** The category the owner's past filings at this merchant agree on: picked to start with. */
  suggestedCategory: CategoryRow | null
  /** How many other entries at this merchant are waiting for a category ("Always" files them too). */
  othersWaiting: number
  /** The category that already files this merchant automatically, if any ("Always" moves it). */
  currentRule: CategoryRow | null
  /** A repayment you recorded by hand that this credit is probably the same money as. */
  twin: MoneyEntryRow | null
  /** People you hold money for in this entry's currency (spends only). */
  holders: Holder[]
  hasNext: boolean
  /** A later entry that "Always" would not file along with this one. */
  hasNextBesidesOthers: boolean
  /** A spend with no shares yet: offer "Paid for someone?". */
  canPayFor: boolean
  onSave: (pick: Pick) => void
  onClose: () => void
}) {
  const { entry: e, needsCategory, cardLast4 } = item
  const { prefs } = useUserPrefs()
  const [pick, setPick] = useState<{ category: Pick['category']; account: Pick['account'] }>(() => ({
    category: needsCategory && suggestedCategory ? { id: suggestedCategory.id, name: suggestedCategory.name } : null,
    account: null,
  }))
  const account = e.account_id ? accounts.find(a => a.id === e.account_id) : undefined
  const spent = formatMinor(e.amount, e.currency)

  // Which person section is open. Money in with a matching sender opens on the
  // question, so a likely repayment is always asked about, never skipped past.
  const [section, setSection] = useState<null | 'paidFor' | 'from' | 'giveBack' | 'cardPay'>(
    e.direction === 'in' && suggestedId ? 'from' : null,
  )
  // `who` is a person id, NEW_PERSON, NOT_REPAYMENT, or '' (not chosen yet).
  const [who, setWho] = useState('')
  const [newName, setNewName] = useState('')
  const [owedText, setOwedText] = useState(() => amountInputText(e.amount, e.currency))
  const [remember, setRemember] = useState(true)
  const person = people.find(p => p.id === who)
  // A card bill paid from a bank (or from no known account): offered on an unshared
  // spend when there is a card to pick. Never the account the money left, whether
  // it was known or is being picked above, and not on a spend made on a card.
  const fromId = pick.account?.id ?? e.account_id
  const fromIsCard = !!fromId && accounts.find(a => a.id === fromId)?.type === 'liability'
  const cards = accounts.filter(a => isCard(a) && a.id !== fromId)
  const canPayCard = canPayFor && !fromIsCard && cards.length > 0
  const [cardId, setCardId] = useState('')
  const cardPayment = section === 'cardPay' ? cards.find(c => c.id === cardId) ?? null : null
  const chosenName = who === NEW_PERSON ? newName.trim() : person?.name ?? ''

  // "Paid for someone" (only while that section is open, and only on an entry
  // with no shares yet, so a save that keeps this editor open can't write twice).
  const asking = canPayFor && section === 'paidFor'
  const check = !asking ? null
    : who === NEW_PERSON ? checkPaidFor(e.amount, e.currency, { personId: null, name: newName, amountText: owedText })
    : person ? checkPaidFor(e.amount, e.currency, { personId: person.id, name: person.name, amountText: owedText })
    : null
  const paidFor = check?.ok ? check.rows : []

  // A repayment: money in from someone, or their money going back out.
  const sender = e.merchant?.trim() || null
  const alreadyRemembered = !!person && !!sender && matchNames(person.match_names).some(n => n.toLocaleLowerCase() === sender.toLocaleLowerCase())
  const offerRemember = section === 'from' && !!sender && (who === NEW_PERSON || (!!person && !alreadyRemembered))
  // Choosing the twin's person means "this is the money I recorded": the bank entry replaces it.
  const replaces = twin && who === twin.settles_person_id ? twin.id : null
  const repayment: RepaymentPick | null =
    (section === 'from' || section === 'giveBack') && who && who !== NOT_REPAYMENT && chosenName
      ? { personId: who === NEW_PERSON ? null : who, name: chosenName, remember: offerRemember && remember ? sender : null, replaces }
      : null

  const problem: Problem | null =
    asking ? (!check ? 'who' : check.ok ? null : check.problem)
    : section === 'from' ? (!who ? 'payer' : who === NEW_PERSON && !newName.trim() ? 'name' : null)
    : section === 'giveBack' ? (!who ? 'payer' : null)
    : section === 'cardPay' ? (!cardPayment ? 'card' : null)
    : null
  const isRepayment = !!repayment
  // "Always file <merchant> under <category>": offered for any merchant, but not
  // for a credit that may be someone paying you back (that is asked each time).
  const [always, setAlways] = useState(false)
  const offerAlways = needsCategory && !isRepayment && section !== 'cardPay' && !!pick.category && !!sender && merchantKey(sender) !== ''
    && !(e.direction === 'in' && (suggestedId || section === 'from'))
  const advances = (offerAlways && always ? hasNextBesidesOthers : hasNext) && resolves(item, { ...pick, paidFor, repayment, cardPayment })
  const canSave = problem === null && (!!pick.category || !!pick.account || paidFor.length > 0 || isRepayment || !!cardPayment)

  const ids = {
    paidForOpen: `paid-for-open-${e.id}`,
    fromOpen: `from-open-${e.id}`,
    giveBackOpen: `give-back-open-${e.id}`,
    cardPayOpen: `card-pay-open-${e.id}`,
    legend: `person-legend-${e.id}`,
    hint: `person-hint-${e.id}`,
  }
  // Focus follows the control that replaced the one just pressed (it unmounts).
  function openSection(next: 'paidFor' | 'from' | 'giveBack' | 'cardPay') {
    setSection(next); setWho(''); setNewName(''); setRemember(true); setAlways(false); setCardId(next === 'cardPay' && cards.length === 1 ? cards[0].id : '')
    if (next === 'paidFor' && people.length === 0) setWho(NEW_PERSON)
    requestAnimationFrame(() => document.getElementById(ids.legend)?.focus())
  }
  function closeSection() {
    const back = section === 'paidFor' ? ids.paidForOpen : section === 'giveBack' ? ids.giveBackOpen : section === 'cardPay' ? ids.cardPayOpen : ids.fromOpen
    setSection(null); setWho(''); setCardId(''); setNewName(''); setOwedText(amountInputText(e.amount, e.currency))
    requestAnimationFrame(() => document.getElementById(back)?.focus())
  }

  // People for "who is it from?": the suggested sender first.
  const payerOptions = useMemo(() => {
    const list = people.map(p => ({ id: p.id, name: p.name }))
    const i = list.findIndex(p => p.id === suggestedId)
    return i > 0 ? [list[i], ...list.slice(0, i), ...list.slice(i + 1)] : list
  }, [people, suggestedId])

  return (
    <div id={`review-panel-${e.id}`} className="flex flex-col gap-6 px-4 pb-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-3 border-t border-border pt-3.5">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">When</dt>
          <dd className="text-[15px] font-semibold tabular-nums">{formatLocalDateTime(e.occurred_at, prefs.tz)}</dd>
        </div>
        {account && (
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{e.direction === 'out' ? 'From' : 'Into'}</dt>
            <dd className="text-[15px] font-semibold">{account.name}</dd>
          </div>
        )}
        {e.merchant && e.merchant !== (e.description || e.merchant) && (
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{e.direction === 'in' ? 'Sender' : 'Merchant'}</dt>
            <dd className="text-[15px] font-semibold">{e.merchant}</dd>
          </div>
        )}
      </dl>

      {section === 'from' && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend id={ids.legend} tabIndex={-1} className={cn(LEGEND, 'outline-none')}>Is this someone paying you back?</FieldLegend>
          <RadioGroup aria-label="Who this money is from" aria-describedby={ids.hint} value={who} onValueChange={v => setWho(String(v))} className="gap-0">
            {payerOptions.map(p => (
              <RadioRow
                key={p.id}
                value={p.id}
                selected={who === p.id}
                label={`Yes, ${p.name}`}
                detail={twin && p.id === twin.settles_person_id
                  ? `you recorded it ${formatLocalDateTime(twin.occurred_at, prefs.tz)}`
                  : p.id === suggestedId && sender ? `matches ${sender}` : undefined}
              />
            ))}
            <RadioRow value={NEW_PERSON} selected={who === NEW_PERSON} label="Yes, someone new" />
            <RadioRow value={NOT_REPAYMENT} selected={who === NOT_REPAYMENT} label="No, it’s income" />
          </RadioGroup>
          {who === NEW_PERSON && (
            <Input
              value={newName}
              maxLength={60}
              aria-invalid={problem === 'name' || undefined}
              onChange={ev => setNewName(ev.currentTarget.value)}
              placeholder="Their name"
              aria-label="Name of the person who sent it"
              className="mt-3 max-w-xs bg-background"
            />
          )}
          {offerRemember && (
            <Label className="min-h-13 gap-3 border-b border-border px-1 text-[15px] font-medium tracking-normal text-foreground">
              <Checkbox
                checked={remember}
                onCheckedChange={checked => setRemember(checked)}
                className="size-[22px] rounded-md border-2 border-foreground"
              />
              <span>Remember “{sender}” is {chosenName || 'them'}</span>
            </Label>
          )}
          <p id={ids.hint} className="pt-2.5 text-[13px] text-muted-foreground">
            {replaces
              ? 'This bank entry takes the place of the one you recorded, so the money counts once.'
              : 'A repayment isn’t income: it lowers what they owe you, or if they owe nothing yet, you hold it for them.'}
          </p>
          <p className="pt-1.5 text-[13px] font-medium text-foreground" aria-live="polite">{problem ? problemHint(problem, spent) : ''}</p>
          {!suggestedId && (
            <Button variant="link" onClick={closeSection} className="self-start px-0">Not a repayment</Button>
          )}
        </FieldSet>
      )}

      {needsCategory && !isRepayment && section !== 'cardPay' && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend className={LEGEND}>{e.direction === 'out' ? 'What was it for?' : 'What was it from?'}</FieldLegend>
          <CategoryPicker
            userId={userId}
            kind={e.direction === 'out' ? 'spend' : 'income'}
            selectedId={pick.category?.id ?? e.category_id}
            onSelect={(id, name) => setPick(p => ({ ...p, category: { id, name } }))}
          />
          {offerAlways && pick.category && (
            <Label className="min-h-13 gap-3 border-b border-border px-1 py-2 text-[15px] font-medium tracking-normal text-foreground">
              <Checkbox
                checked={always}
                onCheckedChange={checked => setAlways(checked)}
                className="size-[22px] rounded-md border-2 border-foreground"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="break-words">Always file “{sender}” under {pick.category.name}</span>
                <span className="text-[13px] font-normal text-muted-foreground">
                  {othersWaiting > 0 ? `The ${othersWaiting} other${othersWaiting === 1 ? '' : 's'} waiting ${othersWaiting === 1 ? 'is' : 'are'} filed too, and new` : 'New'} alerts from it are filed as they arrive{currentRule && currentRule.id !== pick.category.id ? `, instead of under ${currentRule.name}` : ''}. Change it in Settings, Categories.
                </span>
              </span>
            </Label>
          )}
        </FieldSet>
      )}

      {cardLast4 && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend className={LEGEND}>Which account is •{cardLast4}?</FieldLegend>
          <RadioGroup
            aria-label={`Account for card ending ${cardLast4}`}
            value={pick.account?.id ?? ''}
            onValueChange={id => setPick(p => ({ ...p, account: accounts.find(a => a.id === id) ?? null }))}
            className="gap-0"
          >
            {accounts.map(acc => (
              <RadioRow key={acc.id} value={acc.id} selected={pick.account?.id === acc.id} label={acc.name} />
            ))}
          </RadioGroup>
          <p className="pt-2.5 text-[13px] text-muted-foreground">Lifeloom will remember this card for its future alerts.</p>
        </FieldSet>
      )}

      {section === null && (e.direction === 'in' || canPayFor || holders.length > 0 || canPayCard) && (
        <div className="-mt-2 flex flex-col items-start">
          {e.direction === 'in' && (
            <Button id={ids.fromOpen} variant="link" onClick={() => openSection('from')} className="px-0">
              Someone paying me back
            </Button>
          )}
          {canPayFor && (
            <Button id={ids.paidForOpen} variant="link" onClick={() => openSection('paidFor')} className="px-0">
              I paid this for someone
            </Button>
          )}
          {holders.length > 0 && (
            <Button id={ids.giveBackOpen} variant="link" onClick={() => openSection('giveBack')} className="px-0">
              I was giving back someone’s money
            </Button>
          )}
          {canPayCard && (
            <Button id={ids.cardPayOpen} variant="link" onClick={() => openSection('cardPay')} className="px-0">
              Paying a card bill
            </Button>
          )}
        </div>
      )}

      {section === 'cardPay' && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend id={ids.legend} tabIndex={-1} className={cn(LEGEND, 'outline-none')}>Which card did it pay?</FieldLegend>
          <RadioGroup aria-label="The card this paid" aria-describedby={ids.hint} value={cardId} onValueChange={v => setCardId(String(v))} className="gap-0">
            {cards.map(c => <RadioRow key={c.id} value={c.id} selected={cardId === c.id} label={c.name} />)}
          </RadioGroup>
          <p id={ids.hint} className="pt-2.5 text-[13px] text-muted-foreground">
            A card bill isn’t spending: what you bought on the card already counted. It lowers what the card owes.
          </p>
          <p className="pt-1.5 text-[13px] font-medium text-foreground" aria-live="polite">{problem ? problemHint(problem, spent) : ''}</p>
          <Button variant="link" onClick={closeSection} className="self-start px-0">Not a card payment</Button>
        </FieldSet>
      )}

      {asking && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend id={ids.legend} tabIndex={-1} className={cn(LEGEND, 'outline-none')}>Who will pay you back?</FieldLegend>
          <RadioGroup aria-label="Who will pay you back" value={who} onValueChange={v => setWho(String(v))} className="gap-0">
            {people.map(p => <RadioRow key={p.id} value={p.id} selected={who === p.id} label={p.name} />)}
            <RadioRow value={NEW_PERSON} selected={who === NEW_PERSON} label="Someone new" />
          </RadioGroup>
          {who === NEW_PERSON && (
            <Input
              value={newName}
              maxLength={60}
              // Only when there is nobody else to pick; arrowing onto "Someone new" keeps focus in the list.
              autoFocus={people.length === 0}
              aria-invalid={problem === 'name' || undefined}
              onChange={ev => setNewName(ev.currentTarget.value)}
              placeholder="Their name"
              aria-label="Name of the person you paid for"
              className="mt-3 max-w-xs bg-background"
            />
          )}
          <div className="flex items-center gap-3 pt-3">
            <Label htmlFor={`owed-${e.id}`} className="text-[15px] font-medium tracking-normal">They’ll pay back ({currencySymbol(e.currency)})</Label>
            <Input
              id={`owed-${e.id}`}
              inputMode="decimal"
              aria-describedby={ids.hint}
              aria-invalid={problem === 'amount' || problem === 'too-much' || undefined}
              value={owedText}
              onChange={ev => setOwedText(ev.currentTarget.value)}
              className="w-28 bg-background px-3 text-right"
            />
          </div>
          <p id={ids.hint} className="pt-2.5 text-[13px] text-muted-foreground">
            Starts at the whole {spent}; change it if they owe only part. Their part won’t count as your spending, and the People page tracks it until they pay.
          </p>
          <p className="pt-1.5 text-[13px] font-medium text-foreground" aria-live="polite">{problem ? problemHint(problem, spent) : ''}</p>
          <Button variant="link" onClick={closeSection} className="self-start px-0">Not for someone</Button>
        </FieldSet>
      )}

      {section === 'giveBack' && (
        <FieldSet className="min-w-0 gap-0">
          <FieldLegend id={ids.legend} tabIndex={-1} className={cn(LEGEND, 'outline-none')}>Whose money was it?</FieldLegend>
          <RadioGroup aria-label="Whose money you gave back" aria-describedby={ids.hint} value={who} onValueChange={v => setWho(String(v))} className="gap-0">
            {holders.map(h => (
              <RadioRow key={h.personId} value={h.personId} selected={who === h.personId} label={h.name} detail={`you hold ${formatMinor(h.amount, e.currency)}`} />
            ))}
          </RadioGroup>
          <p id={ids.hint} className="pt-2.5 text-[13px] text-muted-foreground">
            Money you give back isn’t spending: it comes off what you hold for them.
          </p>
          <p className="pt-1.5 text-[13px] font-medium text-foreground" aria-live="polite">{problem ? problemHint(problem, spent) : ''}</p>
          <Button variant="link" onClick={closeSection} className="self-start px-0">Not giving money back</Button>
        </FieldSet>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5">
        <Button size="lg" disabled={!canSave} onClick={() => onSave({ ...pick, paidFor, repayment, cardPayment, always: offerAlways && always })}>
          {advances ? 'Save and show the next one' : 'Save'}
        </Button>
        <Button variant="link" onClick={onClose}>Not now</Button>
      </div>
    </div>
  )
}
