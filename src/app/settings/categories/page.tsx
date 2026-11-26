'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, Merge, Pencil } from 'lucide-react'
import { authClient } from '@/lib/auth-client'
import { useCategories } from '@/hooks/use-categories'
import { useArchivedCategories } from '@/hooks/use-archived-categories'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import { planCategoryMerge } from '@/lib/category-merge'
import { mergedRuleMerchants, ruleMerchants, withoutRuleMerchant } from '@/lib/category-rules'
import { db } from '@/lib/dexie'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { ArchivedCollapsible, COUNT_CLASS, FormField, SELECT_CLASS, SettingsCard } from '../_ui'
import { PageShell } from '@/components/layout/page-shell'
import { RowMenu } from '@/components/shared/row-menu'
import { UndoProvider, useUndo } from '@/components/providers/undo-provider'
import type { CategoryRow } from '@/lib/dexie'

const BACK = { href: '/settings', label: 'Settings' }
const DESCRIPTION = 'Add, rename, merge and archive spend and income categories, and see which merchants each one files automatically.'

export default function CategoriesPage() {
  return (
    <UndoProvider>
      <CategoriesPageInner />
    </UndoProvider>
  )
}

function CategoriesPageInner() {
  const router = useRouter()
  const undo = useUndo()
  const [userId, setUserId] = useState<string | null>(null)
  const [newName, setNewName] = useState('')
  const [kind, setKind] = useState<'spend' | 'income'>('spend')
  const [mergingId, setMergingId] = useState<string | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null)
  const [isMerging, setIsMerging] = useState(false)

  useEffect(() => {
    authClient.getSession().then(res => {
      if (!res.data?.user) router.replace('/login')
      else setUserId(res.data.user.id)
    })
  }, [router])

  const categories = useCategories(userId ?? undefined)
  const spend  = categories.filter(c => c.kind === 'spend')
  const income = categories.filter(c => c.kind === 'income')
  const archived = useArchivedCategories(userId ?? undefined)

  async function doMerge(sourceId: string, targetId: string) {
    if (!userId) return
    setIsMerging(true)
    try {
      const [m, r, b] = await Promise.all([
        db.money_entries.where('user_id').equals(userId).toArray(),
        db.recurring_rules.where('user_id').equals(userId).toArray(),
        db.budgets.where('user_id').equals(userId).toArray(),
      ])
      const data = {
        money: m.filter(x => !x.deleted_at),
        recurring: r.filter(x => !x.deleted_at),
        budgets: b.filter(x => !x.deleted_at),
      }
      const ops = planCategoryMerge(sourceId, targetId, data)
      const movedCount = ops.filter(o => o.entity_kind === 'money' || o.entity_kind === 'recurring').length
      for (const op of ops) {
        await applyLocalOp(await generateOp({ entity_kind: op.entity_kind, entity_id: op.entity_id, op_type: op.op_type, payload: op.payload, user_id: userId }))
      }
      // The merged category's "always file" merchants move to the one it merged into.
      const source = categories.find(c => c.id === sourceId)
      const targetCategory = categories.find(c => c.id === targetId)
      const rules = source && targetCategory ? mergedRuleMerchants(source, targetCategory) : null
      if (rules) {
        await applyLocalOp(await generateOp({ entity_kind: 'category', entity_id: targetId, op_type: 'update', payload: { match_merchants: rules }, user_id: userId }))
      }
      undo.push(`Merged into ${targetCategory?.name ?? 'the other category'}: moved ${movedCount} ${movedCount === 1 ? 'entry' : 'entries'}`)
      setMergingId(null)
      setMergeTargetId(null)
      pushPullOnce({ userId }).catch(err => console.error('sync', err))
    } catch (err) {
      console.error('merge', err)
      undo.push('Couldn’t merge those categories. Please try again.')
    } finally {
      setIsMerging(false)
    }
  }

  async function addCategory() {
    if (!userId || !newName.trim()) return
    const sortOrder = (kind === 'spend' ? spend.length : income.length)
    const op = await generateOp({
      entity_kind: 'category',
      entity_id: crypto.randomUUID(),
      op_type: 'create',
      payload: { name: newName.trim(), kind, sort_order: sortOrder, icon: null },
      user_id: userId,
    })
    await applyLocalOp(op)
    setNewName('')
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
  }

  async function updateCategory(id: string, payload: Record<string, string | number | null>) {
    if (!userId) return
    const op = await generateOp({
      entity_kind: 'category',
      entity_id: id,
      op_type: 'update',
      payload,
      user_id: userId,
    })
    await applyLocalOp(op)
    pushPullOnce({ userId }).catch(err => console.error('sync', err))
  }

  async function archiveCategory(id: string) {
    const c = categories.find(x => x.id === id)
    await updateCategory(id, { is_archived: 1 })
    // An archived category's "always file" merchants stop filing until it is restored.
    const paused = ruleMerchants(c?.match_merchants).length > 0 ? '. Its automatic filing is paused' : ''
    undo.push(`Archived ${c?.name ?? 'category'}${paused}`, () => restoreCategory(id))
  }

  async function restoreCategory(id: string) {
    await updateCategory(id, { is_archived: 0 })
  }

  // Stop filing `removed` under this category automatically (saved from the Edit
  // form). Works from the stored value, not the rendered one; undo puts it back
  // unless the rules were changed again meanwhile.
  async function removeRules(c: CategoryRow, removed: string[]) {
    if (!userId || removed.length === 0) return
    const before = (await db.categories.get(c.id))?.match_merchants ?? null
    let after: string | null = before
    for (const m of removed) {
      const next = withoutRuleMerchant(after, m)
      if (next !== undefined) after = next
    }
    if (after === before) return
    await updateCategory(c.id, { match_merchants: after })
    const what = removed.length === 1 ? removed[0] : `${removed.length} merchants`
    undo.push(`${what} won’t be filed under ${c.name} automatically`, async () => {
      if (((await db.categories.get(c.id))?.match_merchants ?? null) === after) await updateCategory(c.id, { match_merchants: before })
    })
  }

  if (!userId) {
    return (
      <PageShell title="Categories" back={BACK} description={DESCRIPTION}>
        <Skeleton className="h-40 w-full rounded-xl" role="status" aria-label="Loading" />
      </PageShell>
    )
  }

  return (
    <PageShell title="Categories" back={BACK} description={DESCRIPTION}>
      <CategorySection
        title="Spend"
        categories={spend}
        allCategories={categories}
        onArchive={archiveCategory}
        onUpdate={updateCategory}
        onRemoveRules={removeRules}
        mergingId={mergingId}
        mergeTargetId={mergeTargetId}
        onMergeChange={setMergingId}
        onMergeTargetChange={setMergeTargetId}
        onMergeConfirm={doMerge}
        isMerging={isMerging}
      />
      <CategorySection
        title="Income"
        categories={income}
        allCategories={categories}
        onArchive={archiveCategory}
        onUpdate={updateCategory}
        onRemoveRules={removeRules}
        mergingId={mergingId}
        mergeTargetId={mergeTargetId}
        onMergeChange={setMergingId}
        onMergeTargetChange={setMergeTargetId}
        onMergeConfirm={doMerge}
        isMerging={isMerging}
      />

      <SettingsCard title="Add a category">
        <FormField label="Name" htmlFor="cat-name">
          <Input id="cat-name" value={newName} onChange={e => setNewName(e.target.value)} placeholder="Health" maxLength={40} aria-label="Category name" />
        </FormField>
        <FormField label="Spend or income" htmlFor="cat-kind">
          <NativeSelect
            id="cat-kind"
            value={kind}
            onChange={e => setKind(e.target.value as 'spend' | 'income')}
            className={SELECT_CLASS}
            aria-label="Spend or income"
          >
            <NativeSelectOption value="spend">Spend</NativeSelectOption>
            <NativeSelectOption value="income">Income</NativeSelectOption>
          </NativeSelect>
        </FormField>
        <Button size="lg" onClick={addCategory}>Add category</Button>
      </SettingsCard>

      {archived.length > 0 && (
        <ArchivedSection archived={archived} onRestore={restoreCategory} />
      )}
    </PageShell>
  )
}

function CategorySection({
  title,
  categories,
  allCategories,
  onArchive,
  onUpdate,
  onRemoveRules,
  mergingId,
  mergeTargetId,
  onMergeChange,
  onMergeTargetChange,
  onMergeConfirm,
  isMerging,
}: {
  title: string
  categories: ReturnType<typeof useCategories>
  allCategories: ReturnType<typeof useCategories>
  onArchive: (id: string) => void
  onUpdate: (id: string, payload: Record<string, string | number | null>) => void
  onRemoveRules: (c: CategoryRow, removed: string[]) => Promise<void>
  mergingId: string | null
  mergeTargetId: string | null
  onMergeChange: (id: string | null) => void
  onMergeTargetChange: (id: string | null) => void
  onMergeConfirm: (sourceId: string, targetId: string) => void
  isMerging: boolean
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  // "Always file" merchants taken off in the Edit form; written on Save, dropped on Cancel.
  const [removedRules, setRemovedRules] = useState<string[]>([])
  const [menuFor, setMenuFor] = useState<string | null>(null)

  function startEdit(c: CategoryRow) {
    setEditingId(c.id)
    setEditName(c.name)
    setRemovedRules([])
    onMergeChange(null)
  }

  async function saveEdit(c: CategoryRow) {
    const trimmed = editName.trim()
    if (!trimmed) return
    // The emoji field is gone from the form; the stored icon is passed through unchanged.
    await onUpdate(c.id, { name: trimmed, icon: c.icon ?? null })
    await onRemoveRules({ ...c, name: trimmed }, removedRules)
    setEditingId(null)
  }

  // The Remove just pressed unmounts: focus the next one, or the name field when none are left.
  function removeRule(c: CategoryRow, merchant: string, left: string[]) {
    const i = left.indexOf(merchant)
    const next = left[i + 1] ?? left[i - 1]
    setRemovedRules(r => [...r, merchant])
    requestAnimationFrame(() => document.getElementById(next ? ruleButtonId(c.id, next) : `cat-edit-${c.id}`)?.focus())
  }

  function startMerge(c: CategoryRow) {
    onMergeChange(c.id)
    onMergeTargetChange(null)
    setEditingId(null)
  }

  return (
    <SettingsCard
      title={title}
      className="gap-0"
      contentClassName="gap-0"
      action={categories.length > 0 ? <span className={COUNT_CLASS}>{categories.length}</span> : undefined}
    >
      <ul>
        {categories.length === 0 && <li className="border-b border-border"><Empty className="px-0 py-6"><EmptyDescription>No {title.toLowerCase()} categories.</EmptyDescription></Empty></li>}
        {categories.map(c => {
          const sameKindActive = allCategories.filter(cat => cat.kind === c.kind)
          const canMerge = sameKindActive.length >= 2
          const rules = ruleMerchants(c.match_merchants)
          if (editingId === c.id) {
            const left = rules.filter(m => !removedRules.includes(m))
            return (
              <li key={c.id} className="flex flex-col gap-3 border-b border-border py-4">
                <FormField label="Name" htmlFor={`cat-edit-${c.id}`}>
                  <Input
                    id={`cat-edit-${c.id}`}
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    maxLength={40}
                    autoFocus
                    aria-label={`New name for ${c.name}`}
                  />
                </FormField>
                {rules.length > 0 && (
                  <div className="flex flex-col">
                    <p id={`cat-rules-${c.id}`} className="text-[13px] font-medium text-muted-foreground">
                      {left.length > 0 ? 'New alerts from these merchants are filed here automatically' : 'Nothing will be filed here automatically once you save'}
                    </p>
                    {left.length > 0 && (
                      <ul aria-labelledby={`cat-rules-${c.id}`}>
                        {left.map(m => (
                          <li key={m} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border">
                            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{m}</span>
                            <Button id={ruleButtonId(c.id, m)} variant="link" className="shrink-0 px-1" onClick={() => removeRule(c, m, left)} aria-label={`Stop filing ${m} under ${c.name} automatically`}>Remove</Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Button onClick={() => saveEdit(c)}>Save</Button>
                  <Button variant="outline" onClick={() => setEditingId(null)}>Cancel</Button>
                </div>
              </li>
            )
          }
          if (mergingId === c.id) {
            return (
              <li key={c.id} className="border-b border-border py-2">
                <div className="flex flex-col gap-2.5 rounded-2xl bg-card p-4">
                  <Label htmlFor={`merge-${c.id}`} className="text-[15px] font-semibold text-foreground">Merge {c.name} into</Label>
                  <NativeSelect
                    id={`merge-${c.id}`}
                    value={mergeTargetId ?? ''}
                    onChange={e => onMergeTargetChange(e.target.value || null)}
                    className={cn(SELECT_CLASS, '[&_select]:border-border')}
                  >
                    <NativeSelectOption value="">Choose a category…</NativeSelectOption>
                    {sameKindActive
                      .filter(cat => cat.id !== c.id)
                      .map(cat => (
                        <NativeSelectOption key={cat.id} value={cat.id}>{cat.name}</NativeSelectOption>
                      ))}
                  </NativeSelect>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      onClick={() => onMergeConfirm(c.id, mergeTargetId ?? '')}
                      disabled={!mergeTargetId || isMerging}
                    >
                      {isMerging ? 'Merging…' : 'Merge'}
                    </Button>
                    <Button variant="outline" onClick={() => onMergeChange(null)}>Cancel</Button>
                  </div>
                </div>
              </li>
            )
          }
          return (
            <li key={c.id} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border">
              <span className="flex min-w-0 flex-1 flex-col py-2">
                <span className="truncate text-[15px] font-medium">{c.name}</span>
                {rules.length > 0 && (
                  <span className="truncate text-[13px] text-muted-foreground">Files automatically: {rules.join(', ')}</span>
                )}
              </span>
              <div className="-mr-2.5 flex shrink-0">
                <RowMenu
                  label={`Actions for ${c.name}`}
                  open={menuFor === c.id}
                  onOpenChange={o => setMenuFor(o ? c.id : null)}
                  items={[
                    { label: 'Edit', icon: Pencil, onSelect: () => startEdit(c) },
                    ...(canMerge ? [{ label: 'Merge into…', icon: Merge, onSelect: () => startMerge(c) }] : []),
                    { label: 'Archive', icon: Archive, onSelect: () => onArchive(c.id) },
                  ]}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </SettingsCard>
  )
}

function ArchivedSection({
  archived,
  onRestore,
}: {
  archived: ReturnType<typeof useArchivedCategories>
  onRestore: (id: string) => void
}) {
  return (
    <ArchivedCollapsible count={archived.length}>
      <ul>
        {archived.map(c => (
          <li key={c.id} className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border">
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{c.name}</span>
            <Button variant="link" className="shrink-0 px-1" onClick={() => onRestore(c.id)} aria-label={`Restore ${c.name}`}>Restore</Button>
          </li>
        ))}
      </ul>
    </ArchivedCollapsible>
  )
}

/** The DOM id of a merchant's Remove button in a category's Edit form. */
function ruleButtonId(categoryId: string, merchant: string): string {
  return `cat-rule-${categoryId}-${merchant.replace(/[^\p{L}\p{N}]+/gu, '-')}`
}
