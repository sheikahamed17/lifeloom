'use client'

import { useCallback } from 'react'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import { useAccounts } from '@/hooks/use-accounts'
import { useUndo } from '@/components/providers/undo-provider'
import { accountTokens, addHintDigits, planAccountBackfill } from '@/lib/account-match'
import { tagEntries, untagEntries } from '@/lib/account-autotag'
import { db, type AccountRow, type MoneyEntryRow } from '@/lib/dexie'
import { applyShareRows } from '@/lib/share-apply'
import { formatMinor } from '@/lib/currency'
import type { ShareDraftRow } from '@/lib/share-edit'
import { withMatchName } from '@/lib/people-match'
import { resurrectPayload } from '@/lib/undo-delete'
import { planAlwaysFile } from '@/lib/category-rules'
import { keepDeleted } from '@/lib/op-log'

/**
 * The fixes an imported entry can need, shared by the Needs-you queue and
 * anything else that resolves one: set its category, tie the card its alert
 * names to an account (learning the digits so the next alert tags itself), or
 * record that it was paid for someone who will pay it back.
 */
export function useMoneyRowActions(userId: string) {
  const entries = useMoneyEntries(userId)
  const activeAccounts = useAccounts(userId)
  const undo = useUndo()

  const setCategory = useCallback(async (e: MoneyEntryRow, categoryId: string, categoryName?: string) => {
    const previous = e.category_id
    await applyLocalOp(await generateOp({
      entity_kind: 'money', entity_id: e.id,
      op_type: 'update', payload: { category_id: categoryId },
      user_id: userId,
    }))
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
    undo.push(categoryName ? `Filed under ${categoryName}` : 'Category set', async () => {
      await applyLocalOp(await generateOp({
        entity_kind: 'money', entity_id: e.id,
        op_type: 'update', payload: { category_id: previous },
        user_id: userId,
      }))
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
    })
  }, [userId, undo])

  // File several imported entries under one category (a confirmed suggestion),
  // with one undo for all of them. Each row is re-read and skipped if it was
  // deleted or filed meanwhile, so a confirm can't clobber another device's
  // choice or bring a deleted entry back; undo clears only rows still filed here.
  const fileUnder = useCallback(async (list: MoneyEntryRow[], categoryId: string, categoryName: string) => {
    const written = await writeCategory(userId, list.map(e => e.id), row => !row.category_id && !row.settles_person_id && !row.pays_account_id, categoryId)
    if (written.length === 0) return
    undo.push(written.length === 1 ? `Filed under ${categoryName}` : `Filed ${written.length} under ${categoryName}`, async () => {
      await writeCategory(userId, written, row => row.category_id === categoryId, null)
    })
  }, [userId, undo])

  // "Always file <merchant> under <category>": turns the rule on (taking the
  // merchant off any other category's rules) and files `list`, the entries
  // waiting at that merchant now; the ingest endpoint files new alerts from
  // then on. One undo turns the rule off again and unfiles what this filed.
  const alwaysFile = useCallback(async (list: MoneyEntryRow[], merchant: string, categoryId: string, categoryName: string) => {
    let undoRules: (() => Promise<void>) | null = null
    try {
      const categories = await db.categories.where('user_id').equals(userId).toArray()
      const target = categories.find(c => c.id === categoryId)
      if (!target) throw new Error(`no category ${categoryId}`)
      const changes = planAlwaysFile(merchant, target, categories)
      // `undoing` puts the old rules back, only where nothing else has changed them since.
      const writeRules = async (undoing: boolean) => {
        for (const ch of changes) {
          if (undoing && ((await db.categories.get(ch.id))?.match_merchants ?? null) !== ch.after) continue
          await applyLocalOp(await generateOp({
            entity_kind: 'category', entity_id: ch.id,
            op_type: 'update', payload: { match_merchants: undoing ? ch.before : ch.after },
            user_id: userId,
          }))
        }
      }
      await writeRules(false)
      undoRules = () => writeRules(true)
      const written = await writeCategory(userId, list.map(e => e.id), row => !row.category_id && !row.settles_person_id && !row.pays_account_id, categoryId)
      if (written.length === 0) pushPullOnce({ userId }).catch(err => console.error('sync', err))
      const name = merchant.trim()
      undo.push(`${written.length > 1 ? `Filed ${written.length}` : 'Filed'} under ${categoryName}. New ${name} alerts will be too`, async () => {
        await writeRules(true)
        const unfiled = await writeCategory(userId, written, row => row.category_id === categoryId, null)
        if (unfiled.length === 0) pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
    } catch (err) {
      console.error('always file', err)
      // The rule may already be on even though filing failed: say so, and let it be undone.
      if (undoRules) {
        pushPullOnce({ userId }).catch(e => console.error('sync', e))
        undo.push(`New ${merchant.trim()} alerts will be filed under ${categoryName}, but the waiting ones couldn’t be filed`, undoRules)
      } else undo.push('Couldn’t save that rule. Try again.')
    }
  }, [userId, undo])

  // Tag this entry to `acc`, remember `last4` as one of acc's hints (unless its
  // name/hints already carry it), then retag every other untagged alert that the
  // learned hint now matches — so the next email from this card is automatic.
  // The toast says what actually happened and undoes all of it.
  const linkCard = useCallback(async (e: MoneyEntryRow, last4: string, acc: AccountRow) => {
    try {
      const alreadyKnown = accountTokens(acc).digits.includes(last4)
      const nextHints = alreadyKnown ? null : addHintDigits(acc.match_hints, last4)
      let learned = acc
      if (nextHints) {
        await applyLocalOp(await generateOp({
          entity_kind: 'account', entity_id: acc.id,
          op_type: 'update', payload: { match_hints: nextHints },
          user_id: userId,
        }))
        learned = { ...acc, match_hints: nextHints }
      }
      const others = planAccountBackfill(entries, activeAccounts.map(a => (a.id === acc.id ? learned : a)))
        .filter(t => t.id !== e.id && t.account_id === acc.id)
      const tags = [{ id: e.id, account_id: acc.id }, ...others]
      const more = Math.max(0, (await tagEntries(userId, tags)) - 1)

      // Future alerts auto-tag only if the digits were saved AND no other account claims them (a tie → untagged).
      const claimedElsewhere = activeAccounts.some(a => a.id !== acc.id && accountTokens(a).digits.includes(last4))
      const auto = (alreadyKnown || nextHints !== null) && !claimedElsewhere
      undo.push(
        auto
          ? `•${last4} → ${acc.name}${more ? ` (+${more} more)` : ''}`
          : `Tagged to ${acc.name}. Future •${last4} alerts won’t auto-tag`,
        async () => {
          // Restore the hints only if nothing else has changed them since.
          if (nextHints && (await db.accounts.get(acc.id))?.match_hints === nextHints) {
            await applyLocalOp(await generateOp({
              entity_kind: 'account', entity_id: acc.id,
              op_type: 'update', payload: { match_hints: acc.match_hints },
              user_id: userId,
            }))
          }
          await untagEntries(userId, tags)
        },
      )
    } catch (err) {
      console.error('link card', err)
    }
  }, [userId, entries, activeAccounts, undo])

  // "Paid for someone": the person (created when new) owes `rows[0].amount` of
  // this entry. Undo removes the share it created; a new person stays (harmless,
  // and the People page can archive them).
  const paidFor = useCallback(async (e: MoneyEntryRow, rows: ShareDraftRow[]) => {
    try {
      const plan = await applyShareRows(userId, e.id, rows)
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
      if (!plan || plan.creates.length === 0) return
      const row = rows[0]
      undo.push(`${row.name} owes you ${formatMinor(row.amount ?? 0, e.currency)}`, async () => {
        for (const c of plan.creates) {
          await applyLocalOp(await generateOp({ entity_kind: 'expense_share', entity_id: c.entity_id, op_type: 'delete', payload: {}, user_id: userId }))
        }
        pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
    } catch (err) {
      console.error('paid for', err)
      undo.push('Couldn’t save who owes you. Try again.')
    }
  }, [userId, undo])

  // A repayment: money in from `who` (or, on an `out` entry, their money given
  // back). Tags the entry, creates the person when new, and optionally remembers
  // the bank's wording of their name so the next credit is suggested exactly.
  // Undo untags the entry and restores the remembered names.
  const markRepayment = useCallback(async (e: MoneyEntryRow, who: RepaymentPick) => {
    try {
      let personId = who.personId
      const name = who.name.trim()
      if (!personId) {
        personId = crypto.randomUUID()
        await applyLocalOp(await generateOp({ entity_kind: 'person', entity_id: personId, op_type: 'create', payload: { name, is_archived: 0 }, user_id: userId }))
      }
      const person = await db.people.get(personId)
      const before = person?.match_names ?? null
      const learned = who.remember ? withMatchName(before, who.remember) : null
      if (learned) {
        await applyLocalOp(await generateOp({ entity_kind: 'person', entity_id: personId, op_type: 'update', payload: { match_names: learned }, user_id: userId }))
      }
      const previous = e.settles_person_id ?? null
      await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { settles_person_id: personId }, user_id: userId }))
      // The same money recorded by hand earlier: this bank entry replaces it.
      const found = who.replaces ? await db.money_entries.get(who.replaces) : undefined
      const twin = found && !found.deleted_at ? found : undefined
      if (twin) await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: twin.id, op_type: 'delete', payload: {}, user_id: userId }))
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
      const amount = formatMinor(e.amount, e.currency)
      const id = personId
      undo.push(e.direction === 'in' ? `${amount} from ${name} · counted as paying you back` : `${amount} back to ${name}`, async () => {
        await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { settles_person_id: previous }, user_id: userId }))
        if (twin) await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: twin.id, op_type: 'update', payload: resurrectPayload('money', twin), user_id: userId }))
        if (learned && (await db.people.get(id))?.match_names === learned) {
          await applyLocalOp(await generateOp({ entity_kind: 'person', entity_id: id, op_type: 'update', payload: { match_names: before }, user_id: userId }))
        }
        pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
    } catch (err) {
      console.error('mark repayment', err)
      undo.push('Couldn’t save the repayment. Try again.')
    }
  }, [userId, undo])

  const markCardPayment = useMarkCardPayment(userId)

  return { setCategory, fileUnder, alwaysFile, linkCard, paidFor, markRepayment, markCardPayment, activeAccounts }
}

/**
 * A card bill payment: this money out paid `card` (null = it isn't a card
 * payment after all). It leaves spending and lowers what the card owes. Undo
 * puts back what was there, unless the entry was changed or deleted since.
 * On its own so the money list can use it without the rest of the row actions.
 */
export function useMarkCardPayment(userId: string) {
  const undo = useUndo()
  return useCallback(async (e: MoneyEntryRow, card: AccountRow | null) => {
    try {
      const previous = e.pays_account_id ?? null
      const next = card?.id ?? null
      // A card can't pay itself (that would cancel the spend and leave the money
      // nowhere), and a repayment stays a repayment.
      if (previous === next || (next && (next === e.account_id || e.settles_person_id))) return
      await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { pays_account_id: next }, user_id: userId }))
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
      const amount = formatMinor(e.amount, e.currency)
      undo.push(card ? `${amount} counted as paying ${card.name}` : `${amount} is no longer a card payment`, async () => {
        // Any update clears a delete, so never write to an entry deleted since.
        const row = await db.money_entries.get(e.id)
        if (!row || row.deleted_at || (row.pays_account_id ?? null) !== next) return
        await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { pays_account_id: previous }, user_id: userId }))
        pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
    } catch (err) {
      console.error('mark card payment', err)
      undo.push('Couldn’t save the card payment. Try again.')
    }
  }, [userId, undo])
}

/**
 * A loan EMI: this money out paid down `loan` (null = it doesn't). It stays
 * spending and lowers what is left on the loan. Undo as for card payments.
 */
export function useMarkLoanPayment(userId: string) {
  const undo = useUndo()
  return useCallback(async (e: MoneyEntryRow, loan: AccountRow | null) => {
    try {
      const previous = e.repays_loan_id ?? null
      const next = loan?.id ?? null
      if (previous === next || (next && (next === e.account_id || e.settles_person_id))) return
      await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { repays_loan_id: next }, user_id: userId }))
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
      const amount = formatMinor(e.amount, e.currency)
      undo.push(loan ? `${amount} counted as an EMI on ${loan.name}` : `${amount} is no longer an EMI`, async () => {
        const row = await db.money_entries.get(e.id)
        if (!row || row.deleted_at || (row.repays_loan_id ?? null) !== next) return
        await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: e.id, op_type: 'update', payload: { repays_loan_id: previous }, user_id: userId }))
        pushPullOnce({ userId }).catch(err => console.error('sync', err))
      })
    } catch (err) {
      console.error('mark loan payment', err)
      undo.push('Couldn’t save the EMI. Try again.')
    }
  }, [userId, undo])
}

// Max money ops before each sync: a batch must never send hundreds of ops in
// one /api/sync request (D1 per-request limits, the 2026-08-05 1102 incident).
const CHUNK = 50

/** Sets `category_id` on each row that still passes `keep`, syncing every 50; returns the ids written. */
async function writeCategory(userId: string, ids: string[], keep: (row: MoneyEntryRow) => boolean, categoryId: string | null): Promise<string[]> {
  const written: string[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    let inChunk = 0
    for (const id of ids.slice(i, i + CHUNK)) {
      const row = await db.money_entries.get(id)
      if (!row || row.deleted_at || !keep(row)) continue
      await applyLocalOp(await generateOp({
        entity_kind: 'money', entity_id: id,
        op_type: 'update', payload: keepDeleted({ category_id: categoryId }),
        user_id: userId,
      }))
      written.push(id)
      inChunk++
    }
    if (inChunk === 0) continue
    // The last chunk syncs in the background, so Undo shows at once; earlier
    // ones sync before the next chunk is written. Offline: stop there, and
    // what was written stays queued for the next sync.
    if (i + CHUNK >= ids.length) { pushPullOnce({ userId }).catch(err => console.error('sync', err)); break }
    try { await pushPullOnce({ userId }) }
    catch (err) { console.error('sync', err); break }
  }
  return written
}

/**
 * Who a repayment is with. `personId` null = a new person named `name`;
 * `remember` = the bank's wording to learn; `replaces` = a by-hand repayment of
 * the same money that this bank entry takes the place of (it's removed).
 */
export type RepaymentPick = { personId: string | null; name: string; remember: string | null; replaces?: string | null }
