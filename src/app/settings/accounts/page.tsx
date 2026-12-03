'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, Pencil, Star } from 'lucide-react'
import { authClient } from '@/lib/auth-client'
import { useAccounts } from '@/hooks/use-accounts'
import { useArchivedAccounts } from '@/hooks/use-archived-accounts'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useExpenseShares } from '@/hooks/use-expense-shares'
import { useTransfers } from '@/hooks/use-transfers'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { useFxRates } from '@/hooks/use-fx-rates'
import { convertViaRates } from '@/lib/fx'
import { withSettlements } from '@/lib/shares'
import { loanIdsOf, loanIdsWith } from '@/lib/loans'
import { accountBalance, openingForBalanceToday, type AccountLike } from '@/lib/accounts'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import { planAccountBackfill } from '@/lib/account-match'
import { tagEntries } from '@/lib/account-autotag'
import { defaultToggleUpdates, pickDefaultAccountId } from '@/lib/default-account'
import { currencySymbol, editableAmount, formatMinor, parseAmountFor, parseSignedAmountFor } from '@/lib/currency'
import { SUPPORTED_CURRENCIES } from '@/lib/op-schemas/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { ArchivedCollapsible, COUNT_CLASS, FormField, SELECT_CLASS, SettingsCard } from '../_ui'
import { PageShell } from '@/components/layout/page-shell'
import { IconTile } from '@/components/shared/icon-tile'
import { RowMenu } from '@/components/shared/row-menu'
import { UndoProvider, useUndo } from '@/components/providers/undo-provider'
import { db, type AccountRow, type MoneyEntryRow } from '@/lib/dexie'

const BACK = { href: '/settings', label: 'Settings' }
const DESCRIPTION = 'Bank accounts, cards and loans, and which card is which.'

/** What an account is, in plain words: no "asset"/"liability" in the UI. A liability is a card unless marked as a loan. */
type Kind = 'asset' | 'card' | 'loan'
const KIND_WORD: Record<Kind, string> = { asset: 'Bank or cash', card: 'Credit card', loan: 'Loan' }
const kindOf = (a: Pick<AccountRow, 'type' | 'liability_kind'>): Kind => a.type === 'asset' ? 'asset' : a.liability_kind === 'loan' ? 'loan' : 'card'
const kindFields = (k: Kind) => ({ type: k === 'asset' ? 'asset' as const : 'liability' as const, liability_kind: k === 'loan' ? 'loan' as const : null })
/**
 * The account's figure today, named for what it means on that kind of account. The
 * owner types what their bank's app shows now; the stored opening balance is worked
 * out from it and the account's entries (openingForBalanceToday).
 */
const TODAY_WORD: Record<Kind, string> = { asset: 'Balance today', card: 'What you owe today', loan: 'Left to pay today' }
const TODAY_HINT: Record<Kind, string> = {
  asset: 'What your bank’s app shows now. New entries move it from there.',
  card: 'The total outstanding in your card’s app, including what isn’t billed yet. A card in credit is a minus amount. New entries move it from there.',
  loan: 'What your lender says is left to pay now. Its EMIs move it from there.',
}

/**
 * A card's credit limit: its own, or the limit of another card it shares (two cards
 * from one bank often share one). Cards & debts shows what is left of it.
 */
function LimitFields({ idPrefix, limit, setLimit, shareId, setShareId, holders, currency, sharedBy = [], error = false }: {
  idPrefix: string
  limit: string
  setLimit: (v: string) => void
  shareId: string
  setShareId: (v: string) => void
  holders: { id: string; name: string }[]
  currency: string
  /** Cards that share this card's limit: it carries the limit, so it can't share another's. */
  sharedBy?: string[]
  error?: boolean
}) {
  const hintId = `${idPrefix}-limit-hint`
  const errId = `${idPrefix}-limit-err`
  return (
    <>
      {holders.length > 0 && sharedBy.length === 0 && (
        <FormField label="Credit limit" htmlFor={`${idPrefix}-share`}>
          <NativeSelect id={`${idPrefix}-share`} className={SELECT_CLASS} value={shareId} onChange={e => setShareId(e.target.value)}>
            <NativeSelectOption value="">Its own limit</NativeSelectOption>
            {holders.map(h => <NativeSelectOption key={h.id} value={h.id}>Shares {h.name}’s limit</NativeSelectOption>)}
          </NativeSelect>
        </FormField>
      )}
      {!shareId && (
        <FormField
          label={`${holders.length > 0 && sharedBy.length === 0 ? 'Limit amount' : 'Credit limit'} (${currencySymbol(currency)})`}
          htmlFor={`${idPrefix}-limit`}
          hint={sharedBy.length > 0
            ? `${sharedBy.join(', ')} ${sharedBy.length === 1 ? 'shares' : 'share'} this card’s limit.`
            : 'Optional. For two cards that share one limit, set it here and choose “Shares …” on the other card.'}
        >
          <Input
            id={`${idPrefix}-limit`}
            value={limit}
            onChange={e => setLimit(e.target.value)}
            placeholder="79,000"
            inputMode="decimal"
            aria-invalid={error || undefined}
            aria-describedby={error ? `${hintId} ${errId}` : hintId}
          />
          {error && <p id={errId} role="alert" className="pt-1 text-[13px] font-medium text-warning">Type a number, like 79,000, or leave it blank.</p>}
        </FormField>
      )}
    </>
  )
}

/** The cards another card can share a limit with: live cards in the same currency that carry their own. */
const limitHolders = (accounts: AccountRow[], selfId: string | null, currency: string) =>
  accounts.filter(a => kindOf(a) === 'card' && a.id !== selfId && !a.limit_shared_with && !!a.credit_limit && a.currency === currency)

/** The typed limit in minor units, null when blank; undefined when it isn't a number. */
function parseLimit(text: string, currency: string): number | null | undefined {
  const t = text.replace(/[₹$€£¥\s]/g, '')
  if (!t) return null
  const v = parseAmountFor(t, currency)
  return v === null ? undefined : v
}

function KindOptions() {
  return (
    <>
      <NativeSelectOption value="asset">{KIND_WORD.asset}</NativeSelectOption>
      <NativeSelectOption value="card">{KIND_WORD.card}</NativeSelectOption>
      <NativeSelectOption value="loan">{KIND_WORD.loan}</NativeSelectOption>
    </>
  )
}

export default function AccountsPage() {
  return (
    <UndoProvider>
      <AccountsPageInner />
    </UndoProvider>
  )
}

function AccountsPageInner() {
  const router = useRouter()
  const undo = useUndo()
  const [userId, setUserId] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<Kind>('asset')
  const [newOpeningBalance, setNewOpeningBalance] = useState('')
  const [newCurrency, setNewCurrency] = useState<typeof SUPPORTED_CURRENCIES[number]>('INR')
  const [matchHints, setMatchHints] = useState('')
  const [newLimit, setNewLimit] = useState('')
  const [newShare, setNewShare] = useState('')
  const [newLimitError, setNewLimitError] = useState(false)

  useEffect(() => {
    authClient.getSession().then(res => {
      if (!res.data?.user) router.replace('/login')
      else setUserId(res.data.user.id)
    })
  }, [router])

  const accounts = useAccounts(userId ?? undefined)
  const archived = useArchivedAccounts(userId ?? undefined)
  const entries = useMoneyEntries(userId ?? undefined)
  const shares = useExpenseShares(userId ?? undefined)
  const transfers = useTransfers(userId ?? undefined)
  const { prefs } = useUserPrefs()
  const { rates } = useFxRates([...SUPPORTED_CURRENCIES])
  const ledger = useMemo(() => withSettlements(entries, shares, loanIdsOf(accounts)), [entries, shares, accounts])
  const balances = useMemo(() => {
    const toAcctFor = (acct: AccountLike) => (e: MoneyEntryRow) => e.currency === acct.currency
      ? e.amount
      : convertViaRates(e.amount, e.currency, acct.currency, e.occurred_at, rates, prefs.fx_overrides ?? {})?.amount ?? 0
    return {
      today: (acct: AccountLike) => accountBalance(acct, ledger, transfers, toAcctFor(acct)),
      // Worked out on the ledger the account will have with its new kind: a switch to or
      // from a loan adds or drops its EMI credits.
      openingFor: (acct: AccountLike & { liability_kind?: 'card' | 'loan' | null }, target: number) =>
        openingForBalanceToday(acct, withSettlements(entries, shares, loanIdsWith(accounts, acct)), transfers, toAcctFor(acct), target),
    }
  }, [ledger, entries, shares, accounts, transfers, rates, prefs.fx_overrides])
  const defaultId = useMemo(() => pickDefaultAccountId(accounts), [accounts])
  const backfill = useMemo(() => planAccountBackfill(entries, accounts), [entries, accounts])
  const [tagged, setTagged] = useState<number | null>(null)
  const [tagging, setTagging] = useState(false)

  async function toggleDefault(id: string) {
    if (!userId) return
    for (const u of defaultToggleUpdates([...accounts, ...archived], id)) {
      await applyLocalOp(await generateOp({
        entity_kind: 'account', entity_id: u.id, op_type: 'update',
        payload: { is_default: u.is_default }, user_id: userId,
      }))
    }
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
  }

  async function runBackfill() {
    if (!userId || tagging) return
    setTagging(true)
    try {
      // Pull first and re-plan from a fresh read: this page doesn't sync on its
      // own, and a tag op on an entry deleted/re-tagged elsewhere would undo that.
      await pushPullOnce({ userId }).catch(err => console.error('sync', err))
      const fresh = await db.money_entries.where('user_id').equals(userId).toArray()
      setTagged(await tagEntries(userId, planAccountBackfill(fresh, accounts)))
    } finally { setTagging(false) }
  }

  async function addAccount() {
    if (!userId || !newName.trim() || !newOpeningBalance.trim()) return
    if (newKind === 'card' && !newShare && parseLimit(newLimit, newCurrency) === undefined) return setNewLimitError(true)
    // A new account has no entries yet, so today's figure is its opening balance.
    const openingBalanceMinor = parseSignedAmountFor(newOpeningBalance, newCurrency)
    if (openingBalanceMinor === null) return

    const op = await generateOp({
      entity_kind: 'account',
      entity_id: crypto.randomUUID(),
      op_type: 'create',
      payload: {
        name: newName.trim(),
        ...kindFields(newKind),
        opening_balance: openingBalanceMinor,
        currency: newCurrency,
        icon: null,
        match_hints: matchHints.trim() || null,
        ...(newKind === 'card' ? { credit_limit: newShare ? null : parseLimit(newLimit, newCurrency) ?? null, limit_shared_with: newShare || null } : {}),
      },
      user_id: userId,
    })
    await applyLocalOp(op)
    setNewName('')
    setNewOpeningBalance('')
    setNewKind('asset')
    setNewCurrency('INR')
    setMatchHints('')
    setNewLimit('')
    setNewShare('')
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
  }

  async function updateAccount(id: string, payload: Record<string, string | number | null>) {
    if (!userId) return
    const op = await generateOp({
      entity_kind: 'account',
      entity_id: id,
      op_type: 'update',
      payload,
      user_id: userId,
    })
    await applyLocalOp(op)
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
  }

  async function archiveAccount(id: string) {
    const name = accounts.find(a => a.id === id)?.name
    await updateAccount(id, { is_archived: 1 })
    undo.push(`Archived ${name ?? 'account'}`, () => restoreAccount(id))
  }

  async function restoreAccount(id: string) {
    await updateAccount(id, { is_archived: 0 })
  }

  if (!userId) {
    return (
      <PageShell title="Accounts" back={BACK} description={DESCRIPTION}>
        <Skeleton className="h-40 w-full rounded-xl" role="status" aria-label="Loading" />
      </PageShell>
    )
  }

  return (
    <PageShell title="Accounts" back={BACK} description={DESCRIPTION}>
      <SettingsCard
        title="Active accounts"
        className="gap-0"
        contentClassName="gap-0"
        action={accounts.length > 0 ? <span className={COUNT_CLASS}>{accounts.length}</span> : undefined}
      >
        <ul>
          {accounts.length === 0 && <li className="border-b border-border"><Empty className="px-0 py-6"><EmptyDescription>Add your first account.</EmptyDescription></Empty></li>}
          {accounts.map(a => (
            <AccountRowItem
              key={a.id}
              account={a}
              isDefault={a.id === defaultId}
              onToggleDefault={toggleDefault}
              onArchive={archiveAccount}
              onUpdate={updateAccount}
              balances={balances}
              holders={limitHolders(accounts, a.id, a.currency)}
              sharedBy={accounts.filter(o => o.limit_shared_with === a.id).map(o => o.name)}
            />
          ))}
        </ul>
        {accounts.length > 0 && (
          <p className="pt-3 text-[13px] text-muted-foreground">
            The starred account is picked for you when you add an entry by hand, voice or receipt.
          </p>
        )}
      </SettingsCard>

      <SettingsCard
        title="Past alerts"
        className="gap-2"
        contentClassName="gap-2"
        action={backfill.length > 0 ? <span className="text-[13px] font-semibold text-warning">{backfill.length} untagged</span> : undefined}
      >
        {backfill.length > 0 ? (
          <div className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3.5">
            <p className="min-w-0 flex-1 text-sm">
              {backfill.length} past SMS or email {backfill.length === 1 ? 'entry matches' : 'entries match'} your accounts but {backfill.length === 1 ? 'has' : 'have'} no account yet.
            </p>
            <Button onClick={runBackfill} disabled={tagging} className="shrink-0">
              {tagging ? 'Tagging…' : `Tag ${backfill.length}`}
            </Button>
          </div>
        ) : (
          <p className="pt-2 text-sm text-muted-foreground">No untagged past alerts match your accounts.</p>
        )}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {tagged ? `Tagged ${tagged} past ${tagged === 1 ? 'entry' : 'entries'}. If an account’s figure today no longer matches your bank’s app, set it again from Edit.` : ''}
        </p>
      </SettingsCard>

      <SettingsCard title="Add an account">
        <FormField label="Name" htmlFor="acc-name">
          <Input
            id="acc-name"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder="Travel Card 4417"
            maxLength={40}
            aria-label="Account name"
          />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Type" htmlFor="acc-type">
            <NativeSelect
              id="acc-type"
              value={newKind}
              onChange={e => setNewKind(e.target.value as Kind)}
              className={SELECT_CLASS}
              aria-label="Account type"
            >
              <KindOptions />
            </NativeSelect>
          </FormField>
          <FormField label="Currency" htmlFor="acc-currency">
            <NativeSelect
              id="acc-currency"
              value={newCurrency}
              onChange={e => setNewCurrency(e.target.value as typeof SUPPORTED_CURRENCIES[number])}
              className={SELECT_CLASS}
              aria-label="Currency"
            >
              {SUPPORTED_CURRENCIES.map(curr => (
                <NativeSelectOption key={curr} value={curr}>{curr}</NativeSelectOption>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <FormField label={TODAY_WORD[newKind]} htmlFor="acc-opening" hint={TODAY_HINT[newKind]}>
          <Input
            id="acc-opening"
            value={newOpeningBalance}
            onChange={e => setNewOpeningBalance(e.target.value)}
            placeholder="0"
            type="text"
            inputMode="decimal"
            aria-label={TODAY_WORD[newKind]}
            aria-describedby="acc-opening-hint"
          />
        </FormField>
        {newKind === 'card' && (
          <LimitFields idPrefix="acc" limit={newLimit} setLimit={v => { setNewLimit(v); setNewLimitError(false) }} shareId={newShare} setShareId={setNewShare} holders={limitHolders(accounts, null, newCurrency)} currency={newCurrency} error={newLimitError} />
        )}
        <FormField
          label="Auto-match hints"
          htmlFor="acc-hints"
          hint="The last four digits in the name are matched for you. Add hints only for extra numbers, like a debit card on a bank account."
        >
          <Input
            id="acc-hints"
            value={matchHints}
            onChange={e => setMatchHints(e.target.value)}
            placeholder="5678, hdfc credit"
            maxLength={200}
            aria-label="Auto-match hints"
          />
        </FormField>
        <Button size="lg" onClick={addAccount}>Add account</Button>
      </SettingsCard>

      {archived.length > 0 && (
        <ArchivedSection archived={archived} onRestore={restoreAccount} />
      )}
    </PageShell>
  )
}

function AccountRowItem({
  balances,
  holders,
  sharedBy,
  account,
  isDefault,
  onToggleDefault,
  onArchive,
  onUpdate,
}: {
  account: AccountRow
  isDefault: boolean
  onToggleDefault: (id: string) => void
  onArchive: (id: string) => void
  onUpdate: (id: string, payload: Record<string, string | number | null>) => void
  balances: { today: (a: AccountLike) => number; openingFor: (a: AccountLike & { liability_kind?: 'card' | 'loan' | null }, target: number) => number }
  holders: AccountRow[]
  sharedBy: string[]
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editOpeningBalance, setEditOpeningBalance] = useState('')   // today's figure, as typed
  const [todayAtStart, setTodayAtStart] = useState('')
  const [todayError, setTodayError] = useState(false)
  const [editMatchHints, setEditMatchHints] = useState('')
  const [editLimit, setEditLimit] = useState('')
  const [editShare, setEditShare] = useState('')
  const [limitError, setLimitError] = useState(false)
  const [editKind, setEditKind] = useState<Kind>(kindOf(account))
  const [menuOpen, setMenuOpen] = useState(false)

  function startEdit(a: AccountRow) {
    setEditingId(a.id)
    setEditName(a.name)
    const today = editableAmount(balances.today(a), a.currency)
    setEditOpeningBalance(today)
    setTodayAtStart(today)
    setEditMatchHints(a.match_hints ?? '')
    setEditLimit(a.credit_limit ? editableAmount(a.credit_limit, a.currency) : '')
    setEditShare(a.limit_shared_with ?? '')
    setLimitError(false)
    setEditKind(kindOf(a))
  }

  async function saveEdit(id: string) {
    const trimmed = editName.trim()
    if (!trimmed) return
    if (editKind === 'card' && !editShare && parseLimit(editLimit, account.currency) === undefined) return setLimitError(true)
    const target = parseSignedAmountFor(editOpeningBalance, account.currency)
    if (target === null) return setTodayError(true)
    // The figure on screen is the one saved: worked out again when it was changed, or
    // when the type changed (the same number means something else on the new type).
    const unchanged = editKind === kindOf(account) && target === parseSignedAmountFor(todayAtStart, account.currency)
    const openingBalanceMinor = unchanged ? account.opening_balance : balances.openingFor({ ...account, ...kindFields(editKind) }, target)
    await onUpdate(id, {
      name: trimmed,
      // The emoji field is gone from the form; the stored icon is passed through unchanged.
      icon: account.icon ?? null,
      // Sent only when it moved, so a name-only edit can't undo a figure set elsewhere.
      ...(openingBalanceMinor !== account.opening_balance ? { opening_balance: openingBalanceMinor } : {}),
      match_hints: editMatchHints.trim() || null,
      // The limit, sent only when it changed (a card that stops being one keeps it, unused).
      ...(() => {
        if (editKind !== 'card') return {}
        const limit = editShare ? null : parseLimit(editLimit, account.currency) ?? null
        const share = editShare || null
        return {
          ...(limit !== (account.credit_limit ?? null) ? { credit_limit: limit } : {}),
          ...(share !== (account.limit_shared_with ?? null) ? { limit_shared_with: share } : {}),
        }
      })(),
      // A card saved as a bank account by mistake can be switched; its entries stay
      // and its balance is worked out again (spending raises what a card owes).
      // Each part sent only when changed, so a stale form elsewhere can't undo a switch.
      ...(kindFields(editKind).type !== account.type ? { type: kindFields(editKind).type } : {}),
      ...(kindFields(editKind).liability_kind !== (account.liability_kind === 'loan' ? 'loan' : null) ? { liability_kind: kindFields(editKind).liability_kind } : {}),
    })
    setEditingId(null)
  }

  if (editingId === account.id) {
    const fid = `acc-edit-${account.id}`
    return (
      <li className="flex flex-col gap-4 border-b border-border py-4">
        <FormField label="Name" htmlFor={`${fid}-name`}>
          <Input
            id={`${fid}-name`}
            value={editName}
            onChange={e => setEditName(e.target.value)}
            maxLength={40}
            autoFocus
            aria-label="Account name"
          />
        </FormField>
        <FormField
          label="Type"
          htmlFor={`${fid}-type`}
          // Always mounted, so a screen reader hears the hint when the type changes.
          hint={<span id={`${fid}-type-hint`} aria-live="polite">{editKind !== kindOf(account)
            ? editKind === 'card'
              ? 'Spending on it will raise what you owe, and payments will lower it. Its entries stay as they are. Check what you owe today, below.'
              : editKind === 'loan'
                ? 'Its EMIs will count as spending and lower what is left on it. Its entries stay as they are. Check what is left to pay today, below.'
                : 'Money in will raise its balance and spending will lower it. Its entries stay as they are. Check its balance today, below.'
            : ''}</span>}
        >
          <NativeSelect id={`${fid}-type`} aria-describedby={`${fid}-type-hint`} className={SELECT_CLASS} value={editKind} onChange={e => setEditKind(e.target.value as Kind)}>
            <KindOptions />
          </NativeSelect>
        </FormField>
        <FormField label={TODAY_WORD[editKind]} htmlFor={`${fid}-opening`} hint={TODAY_HINT[editKind]}>
          <Input
            id={`${fid}-opening`}
            value={editOpeningBalance}
            onChange={e => { setEditOpeningBalance(e.target.value); setTodayError(false) }}
            placeholder="0"
            type="text"
            inputMode="decimal"
            aria-label={TODAY_WORD[editKind]}
            aria-describedby={`${fid}-opening-hint${todayError ? ` ${fid}-opening-err` : ''}`}
            aria-invalid={todayError || undefined}
          />
          {todayError && <p id={`${fid}-opening-err`} role="alert" className="pt-1 text-[13px] font-medium text-warning">Type a number, like 12,575 or -500.</p>}
        </FormField>
        {editKind === 'card' && (
          <LimitFields
            idPrefix={fid}
            limit={editLimit}
            setLimit={v => { setEditLimit(v); setLimitError(false) }}
            shareId={editShare}
            setShareId={setEditShare}
            holders={account.limit_shared_with && !holders.some(h => h.id === account.limit_shared_with)
              ? [...holders, { id: account.limit_shared_with, name: 'a card that no longer carries a limit' }]
              : holders}
            currency={account.currency}
            sharedBy={sharedBy}
            error={limitError}
          />
        )}
        <FormField label="Auto-match hints" htmlFor={`${fid}-hints`}>
          <Input
            id={`${fid}-hints`}
            value={editMatchHints}
            onChange={e => setEditMatchHints(e.target.value)}
            placeholder="5678, hdfc credit"
            maxLength={200}
            aria-label="Auto-match hints"
          />
        </FormField>
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => saveEdit(account.id)}>Save</Button>
          <Button variant="outline" onClick={() => setEditingId(null)}>Cancel</Button>
        </div>
      </li>
    )
  }

  // One line for name + figure, one muted line for what the figure is; actions stay compact.
  const todayFigure = balances.today(account)
  const meta = [
    KIND_WORD[kindOf(account)],
    account.type === 'liability' && todayFigure < 0 ? 'in credit today' : TODAY_WORD[kindOf(account)].toLowerCase(),
    account.match_hints ? `matches ${account.match_hints}` : null,
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <li className="flex min-h-[60px] items-center gap-3 border-b border-border py-2">
      <IconTile name={account.name} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-[15px] font-semibold">{account.name}</span>
          <span className="shrink-0 text-[15px] font-semibold">{formatMinor(account.type === 'liability' && todayFigure < 0 ? -todayFigure : todayFigure, account.currency)}</span>
        </div>
        <p className="truncate text-[13px] text-muted-foreground">{meta}</p>
      </div>
      <div className="-mr-2.5 flex shrink-0">
        <Button
          variant="ghost"
          size="icon-lg"
          onClick={() => onToggleDefault(account.id)}
          aria-pressed={isDefault}
          aria-label={`Default account: ${account.name}`}
          title={isDefault ? 'Default account' : 'Make default'}
        >
          <Star className={isDefault ? 'size-5 fill-foreground text-foreground' : 'size-5 text-muted-foreground'} aria-hidden />
        </Button>
        <RowMenu
          label={`Actions for ${account.name}`}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          items={[
            { label: 'Edit', icon: Pencil, onSelect: () => startEdit(account) },
            { label: 'Archive', icon: Archive, onSelect: () => onArchive(account.id) },
          ]}
        />
      </div>
    </li>
  )
}

function ArchivedSection({
  archived,
  onRestore,
}: {
  archived: ReturnType<typeof useArchivedAccounts>
  onRestore: (id: string) => void
}) {
  return (
    <ArchivedCollapsible count={archived.length}>
      <ul>
        {archived.map(a => (
          <li key={a.id} className="flex min-h-[60px] items-center justify-between gap-3 border-b border-border py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="truncate text-[15px] font-medium">{a.name}</p>
              <p className="text-[13px] text-muted-foreground">{KIND_WORD[kindOf(a)]}</p>
            </div>
            <Button variant="link" className="shrink-0 px-1" onClick={() => onRestore(a.id)} aria-label={`Restore ${a.name}`}>Restore</Button>
          </li>
        ))}
      </ul>
    </ArchivedCollapsible>
  )
}
