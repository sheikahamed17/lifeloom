import { db } from '@/lib/dexie'
import { generateOp, applyLocalOp } from '@/lib/sync-client'
import { planCategoryDedupe, type DedupeCat } from '@/lib/category-dedupe'
import { DEFAULT_CATEGORIES } from '@/lib/seed-categories'
import { keepDeleted } from '@/lib/op-log'

const FLAG = 'categories-deduped-v1'

/**
 * One-time client-side migration that collapses duplicate categories (copies of
 * a default from the old random-uuid multi-device seed) into one, remapping
 * every money/recurring/budget reference and tombstoning the duplicates — all as
 * op-log ops so the change syncs.
 *
 * Runs over Dexie (the source of truth the UI reads; server tables are stale on
 * polluted accounts). Guarded by a sync_meta flag; idempotent (a clean account
 * is a no-op). Safe to retry: canonical creates use deterministic ids and the
 * remaps/tombstones are convergent, so a partial run re-applies cleanly.
 */
export async function runCategoryDedupeOnce({ userId }: { userId: string }): Promise<{ ran: boolean; tombstoned: number }> {
  const done = await db.sync_meta.get(FLAG)
  if (done) return { ran: false, tombstoned: 0 }

  const cats: DedupeCat[] = (await db.categories.where('user_id').equals(userId).toArray())
    .filter(c => !c.deleted_at)
    .map(c => ({ id: c.id, name: c.name, kind: c.kind, icon: c.icon ?? null, sort_order: c.sort_order, color: c.color ?? null, is_archived: c.is_archived ?? 0, match_merchants: c.match_merchants ?? null }))

  const plan = planCategoryDedupe(cats, userId, DEFAULT_CATEGORIES)

  if (plan.tombstones.length === 0) {
    await db.sync_meta.put({ key: FLAG, value: new Date().toISOString() })
    return { ran: true, tombstoned: 0 }
  }

  const apply = async (entity_kind: 'category' | 'money' | 'recurring' | 'budget', entity_id: string, op_type: 'create' | 'update' | 'delete', payload: Record<string, unknown>) => {
    // Updates run over this device's copy, which may still hold rows deleted elsewhere: never undelete them.
    const op = await generateOp({ entity_kind, entity_id, op_type, payload: op_type === 'update' ? keepDeleted(payload) : payload, user_id: userId })
    await applyLocalOp(op)
  }

  // 1. Create the canonical categories that don't yet exist.
  for (const c of plan.canonical) {
    await apply('category', c.id, 'create', {
      name: c.name, kind: c.kind, icon: c.icon, sort_order: c.sort_order, is_archived: c.is_archived === 1 ? 1 : 0,
      ...(c.color ? { color: c.color } : {}),
      ...(c.match_merchants ? { match_merchants: c.match_merchants } : {}),
    })
  }
  // 1b. Surviving categories that already exist take on their copies' "always file" merchants.
  for (const u of plan.ruleUpdates) {
    await apply('category', u.id, 'update', { match_merchants: u.match_merchants })
  }
  // 2. Remap money entries onto the canonical category.
  const money = (await db.money_entries.where('user_id').equals(userId).toArray()).filter(m => !m.deleted_at)
  for (const m of money) {
    const canon = m.category_id ? plan.remap[m.category_id] : undefined
    if (canon) await apply('money', m.id, 'update', { category_id: canon })
  }
  // 3. Remap recurring rules.
  const recurring = (await db.recurring_rules.where('user_id').equals(userId).toArray()).filter(r => !r.deleted_at)
  for (const r of recurring) {
    const canon = r.category_id ? plan.remap[r.category_id] : undefined
    if (canon) await apply('recurring', r.id, 'update', { category_id: canon })
  }
  // 4. Migrate budgets: entity_id === category_id, so re-create on the canonical id.
  //    Several dupe budgets can map to ONE canonical category (a budget set on each
  //    device's own "Rent" dupe). Two blind creates on the same id would let op-order
  //    LWW pick an arbitrary amount and silently drop the other — and could clobber a
  //    budget already set on the canonical id. Instead collapse deterministically:
  //    highest amount wins (a budget is a spending cap — never silently lower it), and
  //    fold any existing canonical-id budget into the max so a stale dupe can't stomp it.
  const budgets = (await db.budgets.where('user_id').equals(userId).toArray()).filter(b => !b.deleted_at)
  const winner = new Map<string, { amount: number; currency: string }>()
  const dupeBudgetIds: string[] = []
  const canonNeedsCreate = new Set<string>()
  for (const b of budgets) {
    const canon = plan.remap[b.category_id]
    if (canon) { dupeBudgetIds.push(b.id); canonNeedsCreate.add(canon) }
    const key = canon ?? b.category_id
    const cur = winner.get(key)
    if (!cur || b.amount > cur.amount) winner.set(key, { amount: b.amount, currency: b.currency })
  }
  for (const id of dupeBudgetIds) await apply('budget', id, 'delete', {})
  for (const canon of canonNeedsCreate) {
    const w = winner.get(canon)!
    await apply('budget', canon, 'create', { category_id: canon, amount: w.amount, currency: w.currency })
  }
  // 5. Tombstone the duplicate categories.
  for (const id of plan.tombstones) {
    await apply('category', id, 'delete', {})
  }

  await db.sync_meta.put({ key: FLAG, value: new Date().toISOString() })
  return { ran: true, tombstoned: plan.tombstones.length }
}
