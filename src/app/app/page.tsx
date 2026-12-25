'use client'

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowUp, CircleHelp, Loader2, PenLine, Plus, X } from 'lucide-react'
import { getSessionUser } from '@/lib/session-user'
import { AppHeader } from '@/components/layout/app-header'
import { ReviewQueue } from '@/components/money/review-queue'
import { MonthSummary, MoneyOverview } from '@/components/money/money-overview'
import { ListSection } from '@/components/shared/list-section'
import { GettingStarted } from '@/components/money/getting-started'
import { MonthPanel } from '@/components/money/month-panel'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Kbd } from '@/components/ui/kbd'
import { ConfirmationChip, type ChipDraft } from '@/components/capture/confirmation-chip'
import { QueryAnswerCard } from '@/components/capture/query-answer-card'
import { QueryTaskListAnswer, QueryLearningListAnswer, QueryNotesListAnswer } from '@/components/capture/query-answers'
import type { QueryPlan } from '@/lib/query-plans'
import { isQueryPlan } from '@/lib/query-plans'
import { speak, cancelSpeech } from '@/lib/speak'
import { speakableAnswer, type SpokenAnswerInput } from '@/lib/speak-answer'
import { useUserPrefs } from '@/hooks/use-user-prefs'
import { MoneyList } from '@/components/money/money-list'
import { MoneyControls } from '@/components/money/money-controls'
import { EMPTY_MONEY_FILTER, type MoneyFilter, type MoneySort } from '@/lib/money-filter-sort'
import { SortControl } from '@/components/shared/sort-control'
import { type DateSort, type TaskSort } from '@/lib/list-sort'
import { VoiceRecorder } from '@/components/capture/voice-recorder'
import { ReceiptButton } from '@/components/capture/receipt-button'
import { TabBar, ABOVE_DOCK, DOCK_CLEARANCE } from '@/components/layout/tab-bar'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { TaskList } from '@/components/tasks/task-list'
import { TaskFilter } from '@/components/tasks/task-filter'
import { TaskTagFilter } from '@/components/tasks/task-tag-filter'
import { ProjectPicker } from '@/components/tasks/project-picker'
import { TaskSummary } from '@/components/tasks/task-summary'
import { LearningList } from '@/components/learning/learning-list'
import { LearningTagFilter } from '@/components/learning/learning-tag-filter'
import { LearningSummary } from '@/components/learning/learning-summary'
import { NotesSummary } from '@/components/notes/notes-summary'
import { NotesList } from '@/components/notes/notes-list'
import { NotesTagFilter } from '@/components/notes/notes-tag-filter'
import { useTabState, type Tab } from '@/hooks/use-tab-state'
import { useCategories } from '@/hooks/use-categories'
import { useTasks, type TaskFilter as TaskFilterValue } from '@/hooks/use-tasks'
import { usePushSubscription } from '@/hooks/use-push-subscription'
import { db, type MoneyEntryRow, type TaskRow, type LearningRow, type NoteRow } from '@/lib/dexie'
import { moneyRowToDraft, taskRowToDraft, learningRowToDraft, noteRowToDraft } from '@/lib/entry-to-draft'
import type { ShareDraftRow } from '@/lib/share-edit'
import { applyShareRows } from '@/lib/share-apply'
import { isCardPayment, owedByPerson } from '@/lib/shares'
import { usePeople } from '@/hooks/use-people'
import { useAccounts } from '@/hooks/use-accounts'
import { PlanAnswerCard } from '@/components/capture/plan-answer-card'
import { toAssistantPlan, type AssistantPlanPayload } from '@/lib/assistant-plan'
import { blankDraftForKind } from '@/lib/blank-draft'
import { manualDraftFromText } from '@/lib/manual-draft'
import { useOnline } from '@/hooks/use-online'
import { useQueuedCount } from '@/hooks/use-queued-count'
import { UndoProvider, useUndo } from '@/components/providers/undo-provider'
import { savedLabel } from '@/lib/capture-feedback'
import { GlobalSearch } from '@/components/layout/global-search'
import { TodayNudge } from '@/components/layout/today-nudge'
import { HelpCard } from '@/components/shared/help-card'
import { keepBootstrapping } from '@/lib/category-bootstrap'
import { generateOp, applyLocalOp, pushPullOnce } from '@/lib/sync-client'
import type { Allocation } from '@/lib/split-transaction'
import { planSplitOfExisting } from '@/lib/split-edit'
import { drainVoiceQueue, markVoiceShown, nextParsedVoice } from '@/lib/voice-queue'
import { callVoiceApiStreaming } from '@/lib/voice-sse'
import { drainReceiptQueue } from '@/lib/receipt-queue'
import { callReceiptApiStreaming } from '@/lib/receipt-sse'
import { saveReceiptDraft, listReceiptDrafts, deleteReceiptDraft, pickNextReceiptDraft } from '@/lib/receipt-drafts'
import type { MoneyPayload } from '@/lib/op-schemas/money'
import { computeNextDue } from '@/lib/recurring'
import { withWebLock } from '@/lib/web-lock'
import { focusRow } from '@/lib/row-focus'

// Delegate to the same engine the cron uses so the FIRST next_due_at clamps
// day-of-month identically to subsequent fires (Jan 31 + 1mo → Feb 28, not
// Mar 3 which raw setUTCMonth would produce).
function nextDueFromAnchor(anchorIso: string, period: 'daily'|'weekly'|'monthly'|'yearly', n: number): string {
  return computeNextDue({
    id: 'tmp',
    period,
    interval_count: n,
    anchor_at: anchorIso,
    next_due_at: anchorIso,
    occurrences_so_far: 0,
    end_condition_kind: 'never',
    end_until: null,
    end_count: null,
    is_active: 1,
  })
}

function AppPageInner() {
  const router = useRouter()
  const [user, setUser] = useState<{ id: string; email: string } | null>(null)
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<ChipDraft | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [categorizeId, setCategorizeId] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [drainTick, setDrainTick] = useState(0)
  const [queryPlan, setQueryPlan] = useState<QueryPlan | null>(null)
  // Several things at once (or a change to many entries): run on the device, previewed before any change.
  const [assistantPlan, setAssistantPlan] = useState<AssistantPlanPayload | null>(null)
  const [planSource, setPlanSource] = useState<'voice' | 'manual'>('manual')
  // Bumped for every plan that arrives, so repeating the same sentence runs a fresh card.
  const [planNonce, setPlanNonce] = useState(0)
  const [querySource, setQuerySource] = useState<'voice' | 'text' | null>(null)
  const [parsing, setParsing] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  // Phone only: voice, receipt, "by hand" and help sit behind the + in the capture field.
  const [toolsOpen, setToolsOpen] = useState(false)
  // Unplaced input is never wiped silently (critique P0): the text stays and this explains.
  const [captureNotice, setCaptureNotice] = useState<null | 'unplaced' | 'unreachable' | 'rate_limited'>(null)
  const undo = useUndo()
  const captureInputRef = useRef<HTMLInputElement>(null)
  // Phone: while the capture field is focused the keyboard is up. The dock would ride up with it and
  // crowd the field, so it is hidden and the field sits on the bottom edge (just above the keyboard).
  // Leaving is delayed a moment so a tap on Send or + lands before the layout moves back.
  const [captureTyping, setCaptureTyping] = useState(false)
  const captureBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (captureBlurTimer.current) clearTimeout(captureBlurTimer.current) }, [])
  function onCaptureFocus() {
    if (captureBlurTimer.current) clearTimeout(captureBlurTimer.current)
    setCaptureTyping(true)
  }
  function onCaptureBlur() {
    if (captureBlurTimer.current) clearTimeout(captureBlurTimer.current)
    captureBlurTimer.current = setTimeout(() => setCaptureTyping(false), 200)
  }
  const captureResultRef = useRef<HTMLDivElement>(null)

  // The editor takes focus when it opens and gives it back when it closes: to the row
  // that was being edited, else (keyboard users) to the capture field. Pointer users
  // after a new capture are left alone, so a phone keyboard doesn't pop back up.
  const chipRef = useRef<HTMLDivElement>(null)
  const chipReturnRow = useRef<string | null>(null)
  const chipWasOpen = useRef(false)
  const lastInputKeyboard = useRef(false)
  useEffect(() => {
    const onKey = () => { lastInputKeyboard.current = true }
    const onPointer = () => { lastInputKeyboard.current = false }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])
  useEffect(() => { if (editId) chipReturnRow.current = editId }, [editId])
  const chipOpen = draft !== null
  useEffect(() => {
    if (chipOpen) {
      chipWasOpen.current = true
      const root = chipRef.current
      if (root && !root.contains(document.activeElement)) {
        root.querySelector<HTMLElement>('[role="group"]')?.focus({ preventScroll: true })
      }
      return
    }
    if (!chipWasOpen.current) return
    chipWasOpen.current = false
    const rowId = chipReturnRow.current
    chipReturnRow.current = null
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    if (rowId && focusRow(rowId, 'menu')) return
    if (lastInputKeyboard.current) captureInputRef.current?.focus()
  }, [chipOpen])

  // "/" jumps to the capture field from anywhere on the page (frequent-user shortcut).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return
      // Not while typing, and not while a dialog, menu or list box is open: there "/" belongs to it.
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
      e.preventDefault()
      captureInputRef.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // The capture field stays on screen, so a capture can start deep in the list: bring
  // whatever it opens (editor, answer, help, the "couldn't tell" message) into view.
  const captureResult = draft ? 'chip' : assistantPlan ? `plan-${planNonce}` : queryPlan ? 'answer' : showHelp ? 'help' : captureNotice
  useEffect(() => {
    if (!captureResult) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    captureResultRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  }, [captureResult])
  const [activeTab, setTab] = useTabState()
  const { prefs } = useUserPrefs()
  const searchParams = useSearchParams()
  const online = useOnline()
  const queuedCount = useQueuedCount()

  // Global search "jump to row": after switching tabs, scroll the target row into
  // view + flash it. Retries because the destination list renders async (useLiveQuery).
  useEffect(() => {
    if (!focusId) return
    let tries = 0
    const timers: ReturnType<typeof setTimeout>[] = []
    const tryScroll = () => {
      const el = document.getElementById(`pulse-row-${focusId}`)
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        el.classList.add('pulse-flash')
        // NOT pushed to `timers`: setFocusId(null) below re-runs this effect, whose
        // cleanup clears `timers`. The removal must survive that so the class is
        // actually removed (else a later jump to the same row can't re-animate).
        setTimeout(() => el.classList.remove('pulse-flash'), 1200)
        setFocusId(null)
        return
      }
      if (tries++ < 8) timers.push(setTimeout(tryScroll, 120))
      else setFocusId(null)
    }
    timers.push(setTimeout(tryScroll, 0))
    return () => { timers.forEach(clearTimeout) }
  }, [focusId, activeTab])
  const [taskFilter, setTaskFilter] = useState<TaskFilterValue>('open')
  const [taskProjectId, setTaskProjectId] = useState<string | null>(null)
  const [taskTag, setTaskTag] = useState<string | null>(null)
  const [taskSort, setTaskSort] = useState<TaskSort>('due')
  const [selectedLearningTag, setSelectedLearningTag] = useState<string | null>(null)
  const [learningSort, setLearningSort] = useState<DateSort>('newest')
  const [selectedNotesTag, setSelectedNotesTag] = useState<string | null>(null)
  const [notesSort, setNotesSort] = useState<DateSort>('newest')
  const [notesSearchQuery, setNotesSearchQuery] = useState('')
  const [notesSearchInputValue, setNotesSearchInputValue] = useState('')
  const notesSearchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { status: pushStatus, subscribe: pushSubscribe } = usePushSubscription()
  const [showPushNudge, setShowPushNudge] = useState(false)
  const [moneyFilter, setMoneyFilter] = useState<MoneyFilter>(EMPTY_MONEY_FILTER)
  const [moneySort, setMoneySort] = useState<MoneySort>('date-desc')

  // Debounce notes search input (~150ms)
  useEffect(() => {
    if (notesSearchDebounceRef.current) clearTimeout(notesSearchDebounceRef.current)
    notesSearchDebounceRef.current = setTimeout(() => {
      setNotesSearchQuery(notesSearchInputValue)
    }, 150)
    return () => {
      if (notesSearchDebounceRef.current) clearTimeout(notesSearchDebounceRef.current)
    }
  }, [notesSearchInputValue])

  useEffect(() => {
    getSessionUser().then(res => {
      if (!res.data?.user) router.replace('/login')
      else setUser({ id: res.data.user.id, email: res.data.user.email })
    })
  }, [router])

  useEffect(() => {
    if (!user) return
    // Sync first, then seed only a new account, then the one-time duplicate
    // cleanup; tried again until the first sync gets through.
    return keepBootstrapping({ userId: user.id })
  }, [user])

  // Deep-link from an ingest push: /app?categorize=<id> → open that row's inline
  // category picker on the Money tab, then strip the param. Runs once per id.
  const categorizeHandledRef = useRef<string | null>(null)
  useEffect(() => {
    if (!user) return
    const cid = searchParams.get('categorize')
    if (!cid || categorizeHandledRef.current === cid) return
    categorizeHandledRef.current = cid
    setTab('money')
    setCategorizeId(cid)
    router.replace('/app?tab=money')
  }, [user, searchParams, router, setTab])

  // Periodic sync lives in <BackgroundSync /> (root layout) so every page fills in.

  useEffect(() => {
    if (!user) return
    const onOnline = () => {
      withWebLock('pulse-voice-drain', async () => {
        await drainVoiceQueue({
          processBlob: async (blob) => {
            // Background drain: events are ignored (no UI to update). /api/voice
            // saves nothing itself, so hand the result back: the queue keeps it
            // until the effect below shows it (it used to be discarded here).
            const final = await callVoiceApiStreaming(blob, () => {})
            if (!final) throw new Error('voice drain failed')
            setDrainTick(t => t + 1)
            return { ok: true, result: { intent: final.intent, payload: final.payload, transcript: final.transcript } }
          },
          maxRetries: 3,
        })
      }).catch(err => console.error('drain', err))
    }
    window.addEventListener('online', onOnline)
    onOnline()
    return () => window.removeEventListener('online', onOnline)
  }, [user])

  useEffect(() => {
    if (!user) return
    const onOnline = () => {
      withWebLock('pulse-receipt-drain', async () => {
        await drainReceiptQueue({
          processBlob: async (blob) => {
            // Background drain: parse server-side, then PERSIST the parsed money
            // payload as a receipt draft so it survives reload and later surfaces as
            // the confirmation chip (was discarded here). The R2 image is referenced
            // by payload.receipt_key; drainTick nudges the surfacing effect.
            const final = await callReceiptApiStreaming(blob, () => {})
            if (!final) throw new Error('receipt drain failed')
            await saveReceiptDraft(final.payload as MoneyPayload)
            setDrainTick(t => t + 1)
            return { ok: true }
          },
          maxRetries: 3,
        })
      }).catch(err => console.error('receipt drain', err))
    }
    window.addEventListener('online', onOnline)
    onOnline()
    return () => window.removeEventListener('online', onOnline)
  }, [user])

  // Surface a background-drained voice recording the way a live one is shown,
  // one at a time and only when the chip slot is free. Taken off the queue
  // first, so it is shown once.
  useEffect(() => {
    if (!user || draft !== null || parsing || queryPlan !== null) return
    let cancelled = false
    ;(async () => {
      const next = await nextParsedVoice()
      if (cancelled || !next) return
      await markVoiceShown(next.id)
      const { intent, payload, transcript } = next.result
      // No chat help for a recording made earlier: keep its words in the field.
      handleVoiceParsed(payload, transcript, intent === 'chat' ? undefined : intent)
    })()
    return () => { cancelled = true }
    // handleVoiceParsed only calls state setters; drainTick re-runs this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, draft, parsing, queryPlan, drainTick])

  // Surface a background-drained receipt as the confirmation chip — one at a time,
  // only when the chip slot is free (never clobbers an active edit). Re-runs when
  // `draft` clears (after confirm/cancel) → pops the next drained draft.
  useEffect(() => {
    if (!user || draft !== null || parsing || queryPlan !== null) return
    let cancelled = false
    ;(async () => {
      const next = pickNextReceiptDraft(await listReceiptDrafts())
      if (cancelled || !next) return
      setDraft({
        ...next.payload,
        kind: 'money',
        draftId: next.id,
        receiptPreviewUrl: next.payload.receipt_key ? `/api/receipt/${next.payload.receipt_key}` : undefined,
      } as ChipDraft)
    })()
    return () => { cancelled = true }
  }, [user, draft, parsing, queryPlan, drainTick])

  const categories = useCategories(user?.id)
  const people = usePeople(user?.id)
  const accounts = useAccounts(user?.id)
  const categoryById = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])

  const openTasksForBadge = useTasks(user?.id, 'open')
  const taskBadgeCount = useMemo(() => {
    const now = new Date().toISOString()
    return openTasksForBadge.filter(t => !t.due_at || t.due_at <= now).length
  }, [openTasksForBadge])

  function handleAnswerResult(input: SpokenAnswerInput) {
    if (querySource === 'voice') speak(speakableAnswer(input))
  }

  // What a recording becomes: help for a chat, the words in the field when it
  // couldn't be placed, a plan, an answer, or the confirmation chip.
  function handleVoiceParsed(payload: unknown, transcript: string, intent?: string) {
    if (intent === 'chat') {
      setShowHelp(true)
    } else if (!payload) {
      setText(transcript)
      setCaptureNotice('unplaced')
    } else if (toAssistantPlan(payload)) {
      showPlan(toAssistantPlan(payload)!, 'voice')
    } else if (isQueryPlan(payload)) {
      setQueryPlan(payload)
      setQuerySource('voice')
    } else {
      setDraft(payload as ChipDraft)
    }
  }

  function dismissQuery() {
    cancelSpeech()
    setQueryPlan(null)
    setQuerySource(null)
  }

  function tabKind(): 'money' | 'task' | 'learning' | 'note' {
    return activeTab === 'tasks' ? 'task' : activeTab === 'learning' ? 'learning' : activeTab === 'notes' ? 'note' : 'money'
  }

  function addManually() {
    setDraft(manualDraftFromText(tabKind(), text, prefs.primary_currency ?? 'INR', new Date().toISOString()))
    setText('')
    setCaptureNotice(null)
  }

  /** Close the capture loop: say what was saved, offer Undo, and scroll to + flash the new row. */
  function announceSaved(label: string, rowId: string | null, revert?: () => Promise<void>) {
    undo.push(label, revert && (async () => {
      await revert()
      if (user) pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
    }))
    if (rowId) setFocusId(rowId)
  }

  async function deleteCreated(kind: 'money' | 'task' | 'learning' | 'note' | 'recurring' | 'budget', ids: string[]) {
    if (!user) return
    for (const id of ids) await applyLocalOp(await generateOp({ entity_kind: kind, entity_id: id, op_type: 'delete', payload: {}, user_id: user.id }))
  }

  // A plan arrived (typed or spoken): it replaces whatever answer was showing.
  function showPlan(plan: AssistantPlanPayload, source: 'voice' | 'manual') {
    dismissQuery()
    setShowHelp(false)
    setAssistantPlan(plan)
    setPlanSource(source)
    setPlanNonce(n => n + 1)
  }
  function dismissPlan() {
    setAssistantPlan(null)
    requestAnimationFrame(() => captureInputRef.current?.focus())
  }

  async function parseText() {
    if (!text.trim() || !user) return
    setCaptureNotice(null)
    setAssistantPlan(null)   // a new capture replaces a plan card, even one still previewing
    if (!online) {
      setDraft(manualDraftFromText(tabKind(), text.trim(), prefs.primary_currency ?? 'INR', new Date().toISOString()))
      setText('')
      return
    }
    setParsing(true)
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          categories: categories.map(c => ({ id: c.id, name: c.name, kind: c.kind })),
          people: people.map(p => ({ id: p.id, name: p.name })),
          accounts: accounts.map(a => ({ name: a.name })),
          supports: ['assistant_plan'],
        }),
      })
      if (res.status === 429) { setCaptureNotice('rate_limited'); return }
      if (!res.ok) throw new Error(`/api/agent ${res.status}`)
      const data = await res.json() as { intent: string; payload: ChipDraft | QueryPlan | SettleSharePayload | null }

      if (data.intent === 'chat') {
        setShowHelp(true)
        setText('')
        return
      }

      if (!data.payload) {
        setCaptureNotice('unplaced')
        return
      }
      if (isSettleSharePayload(data.payload)) {
        await startSettlement(data.payload)
        setText('')
        return
      }
      const plan = toAssistantPlan(data.payload)
      if (plan) {
        showPlan(plan, 'manual')
        setText('')
        return
      }
      if (isQueryPlan(data.payload)) {
        setQueryPlan(data.payload)
        setQuerySource('text')
        setText('')
      } else {
        setDraft(data.payload as ChipDraft)
        setText('')
      }
    } catch (err) {
      console.error(err)
      setCaptureNotice('unreachable')
    } finally {
      setParsing(false)
    }
  }

  async function editMoney(r: MoneyEntryRow) {
    if (draft) return
    // Existing shares ride along so the chip can show / edit them.
    const shares = (await db.expense_shares.where('money_entry_id').equals(r.id).toArray()).filter(s => !s.deleted_at)
    const people = shares.length ? await db.people.where('user_id').equals(r.user_id).toArray() : []
    const nameById = new Map(people.map(p => [p.id, p.name]))
    const shared_with: ShareDraftRow[] = shares.map(s => ({
      share_id: s.id, person_id: s.person_id, name: nameById.get(s.person_id) ?? 'Someone', amount: s.amount, settled: !!s.settled_at,
    }))
    setEditId(r.id)
    setDraft({ ...moneyRowToDraft(r), shared_with })
  }
  function editTask(r: TaskRow) { if (draft) return; setEditId(r.id); setDraft(taskRowToDraft(r)) }
  function editLearning(r: LearningRow) { if (draft) return; setEditId(r.id); setDraft(learningRowToDraft(r)) }
  function editNote(r: NoteRow) { if (draft) return; setEditId(r.id); setDraft(noteRowToDraft(r)) }

  async function updateEntry(final: ChipDraft, id: string) {
    if (!user) return
    let entity_kind: 'money' | 'task' | 'learning' | 'note'
    let payload: Record<string, unknown>
    switch (final.kind) {
      case 'money':
        entity_kind = 'money'
        payload = { amount: final.amount, currency: final.currency, direction: final.direction, category_id: final.category_id ?? null, description: final.description ?? null, merchant: final.merchant ?? null, tags: final.tags ?? [], occurred_at: final.occurred_at, account_id: final.account_id ?? null }
        break
      case 'task':
        entity_kind = 'task'
        payload = { title: final.title, due_at: final.due_at ?? null, priority: final.priority, tags: final.tags ?? [], project_id: final.project_id ?? null }
        break
      case 'learning':
        entity_kind = 'learning'
        payload = { text: final.text, tags: final.tags ?? [], attribution: final.attribution ?? null }
        break
      case 'note':
        entity_kind = 'note'
        payload = { body: final.body, title: final.title ?? null, tags: final.tags ?? [] }
        break
      default:
        setDraft(null); setEditId(null)
        return // budget is not edited via the chip
    }
    const op = await generateOp({ entity_kind, entity_id: id, op_type: 'update', payload, user_id: user.id })
    await applyLocalOp(op)
    // A card bill payment isn't spending, so nobody can owe a share of it (the card's purchases carry the shares).
    if (final.kind === 'money' && !isCardPayment((await db.money_entries.get(id)) ?? {})) {
      await applyShareChanges(id, final.direction === 'out' ? (final.shared_with ?? []) : [])
    }
    setDraft(null); setEditId(null)
    announceSaved(savedLabel({ kind: 'edit' }), id)
    pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
  }

  // Split an already-saved money entry: it becomes the first part (same id,
  // receipt and history) and the other allocations are created alongside it in
  // the same split group — the same N-entries shape the create path writes.
  async function splitExistingEntry(final: Extract<ChipDraft, { kind: 'money' }>, id: string, allocations: Allocation[]) {
    if (!user) return
    const plan = planSplitOfExisting({ entryId: id, final, allocations, newId: () => crypto.randomUUID() })
    await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: plan.update.entity_id, op_type: 'update', payload: plan.update.payload, user_id: user.id }))
    for (const part of plan.creates) {
      await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: part.entity_id, op_type: 'create', payload: part.payload, user_id: user.id }))
    }
    setDraft(null); setEditId(null)
    announceSaved(savedLabel({ kind: 'money', amount: final.amount, currency: final.currency, direction: final.direction, parts: allocations.length }), null)
    pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
  }

  // "Arun paid me 300": a repayment of any amount, recorded as a money-in entry
  // tagged to Arun (never income). The chip shows what he owed and what is left.
  // An unknown name opens the People page instead of inventing a person.
  async function startSettlement(p: SettleSharePayload) {
    if (!user) return
    const match = p.person_id ? people.find(x => x.id === p.person_id) : people.find(x => x.name.trim().toLocaleLowerCase() === p.person_name.trim().toLocaleLowerCase())
    if (!match) { router.push('/settings/people'); return }
    const [entries, shares] = await Promise.all([
      db.money_entries.where('user_id').equals(user.id).toArray(),
      db.expense_shares.where('[user_id+person_id]').equals([user.id, match.id]).toArray(),
    ])
    const row = owedByPerson(entries, shares, [match]).find(r => r.personId === match.id)
    setDraft({
      kind: 'settle', person_id: match.id, person_name: match.name, amount: p.amount, currency: p.currency,
      owed: row?.byCurrency[p.currency] ?? 0,
    })
  }

  // "Shared with": people who owe part of an entry (see applyShareRows).
  async function applyShareChanges(entryId: string, rows: ShareDraftRow[]) {
    if (!user) return
    await applyShareRows(user.id, entryId, rows)
  }

  async function confirmEntry(
    final: ChipDraft,
    recurring: { enabled: boolean; period: 'daily'|'weekly'|'monthly'|'yearly'; intervalCount: number },
    splitAllocations?: Allocation[],
  ) {
    if (!user) return
    if (final.kind === 'settle') {
      const entryId = crypto.randomUUID()
      await applyLocalOp(await generateOp({
        entity_kind: 'money', entity_id: entryId, op_type: 'create', user_id: user.id,
        payload: {
          amount: final.amount, currency: final.currency, direction: 'in', category_id: null,
          description: `From ${final.person_name}`, occurred_at: new Date().toISOString(), source: 'voice',
          receipt_key: null, raw_input: null, recurring_rule_id: null, merchant: null, tags: [],
          account_id: final.account_id ?? null, settles_person_id: final.person_id,
        },
      }))
      setDraft(null); setEditId(null)
      announceSaved(savedLabel({ kind: 'settle', personName: final.person_name, amount: final.amount, currency: final.currency }), null, async () => {
        await applyLocalOp(await generateOp({ entity_kind: 'money', entity_id: entryId, op_type: 'delete', payload: {}, user_id: user.id }))
      })
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }
    if (editId) {
      if (final.kind === 'money' && splitAllocations && splitAllocations.length > 0) {
        await splitExistingEntry(final, editId, splitAllocations)
      } else {
        await updateEntry(final, editId)
      }
      return
    }

    if (final.kind === 'task') {
      const taskId = crypto.randomUUID()
      const op = await generateOp({
        entity_kind: 'task',
        entity_id: taskId,
        op_type: 'create',
        payload: {
          title: final.title,
          due_at: final.due_at ?? null,
          priority: final.priority,
          completed_at: null,
          source: final.source,
          raw_input: final.raw_input ?? null,
          recur_period: recurring.enabled ? recurring.period : null,
          recur_interval: recurring.enabled ? recurring.intervalCount : null,
          tags: final.tags ?? [],
          project_id: final.project_id ?? null,
        },
        user_id: user.id,
      })
      await applyLocalOp(op)
      if (activeTab !== 'tasks') setTab('tasks')
      setDraft(null)
      setEditId(null)
      announceSaved(savedLabel({ kind: 'task', title: final.title }), taskId, () => deleteCreated('task', [taskId]))
      if (final.due_at && pushStatus === 'unsubscribed') {
        try {
          const shown = await db.sync_meta.get('push-nudge-shown')
          if (!shown) setShowPushNudge(true)
        } catch (err) {
          console.warn('nudge check failed:', err)
        }
      }
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }

    if (final.kind === 'learning') {
      const learningId = crypto.randomUUID()
      const op = await generateOp({
        entity_kind: 'learning',
        entity_id: learningId,
        op_type: 'create',
        payload: {
          text: final.text,
          tags: final.tags,
          attribution: final.attribution ?? null,
          occurred_at: final.occurred_at,
          source: final.source,
        },
        user_id: user.id,
      })
      await applyLocalOp(op)
      if (activeTab !== 'learning') setTab('learning')
      setDraft(null)
      setEditId(null)
      announceSaved(savedLabel({ kind: 'learning' }), learningId, () => deleteCreated('learning', [learningId]))
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }

    if (final.kind === 'note') {
      const noteId = crypto.randomUUID()
      const op = await generateOp({
        entity_kind: 'note',
        entity_id: noteId,
        op_type: 'create',
        payload: {
          body: final.body,
          title: final.title ?? null,
          tags: final.tags,
          occurred_at: final.occurred_at,
          source: final.source,
        },
        user_id: user.id,
      })
      await applyLocalOp(op)
      if (activeTab !== 'notes') setTab('notes')
      setDraft(null)
      setEditId(null)
      announceSaved(savedLabel({ kind: 'note', title: final.title ?? null, body: final.body }), noteId, () => deleteCreated('note', [noteId]))
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }

    if (final.kind === 'budget') {
      const existing = await db.budgets.get(final.category_id)
      const op = await generateOp({
        entity_kind: 'budget',
        entity_id: final.category_id,
        op_type: existing ? 'update' : 'create',
        payload: { category_id: final.category_id, amount: final.amount, currency: final.currency },
        user_id: user.id,
      })
      await applyLocalOp(op)
      setDraft(null)
      setEditId(null)
      announceSaved(savedLabel({ kind: 'budget', categoryName: final.category_name, amount: final.amount, currency: final.currency }), null, existing
        ? async () => { await applyLocalOp(await generateOp({ entity_kind: 'budget', entity_id: final.category_id, op_type: 'update', payload: { category_id: existing.category_id, amount: existing.amount, currency: existing.currency }, user_id: user.id })) }
        : () => deleteCreated('budget', [final.category_id]))
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }

    // Split: one payment across N categories → N money entries sharing a
    // split_group_id. Each part is an ordinary entry, so every aggregation
    // (budgets/analytics/account balance/net worth) treats it as-is — no
    // special-casing anywhere. Recurring is not combined with split (v1).
    if (splitAllocations && splitAllocations.length > 0) {
      const groupId = crypto.randomUUID()
      const partIds: string[] = []
      for (const alloc of splitAllocations) {
        const partId = crypto.randomUUID()
        partIds.push(partId)
        const partOp = await generateOp({
          entity_kind: 'money',
          entity_id: partId,
          op_type: 'create',
          payload: {
            amount: alloc.amount, currency: final.currency, direction: final.direction,
            category_id: alloc.category_id ?? null,
            description: final.description ?? null,
            merchant: final.merchant ?? null,
            tags: final.tags ?? [],
            occurred_at: final.occurred_at,
            source: final.source,
            raw_input: final.raw_input ?? null,
            recurring_rule_id: null,
            receipt_key: final.receipt_key ?? null,
            account_id: final.account_id ?? null,
            split_group_id: groupId,
          },
          user_id: user.id,
        })
        await applyLocalOp(partOp)
      }
      if (final.draftId) await deleteReceiptDraft(final.draftId)
      if (activeTab !== 'money') setTab('money')
      setDraft(null)
      setEditId(null)
      announceSaved(
        savedLabel({ kind: 'money', amount: final.amount, currency: final.currency, direction: final.direction, parts: splitAllocations.length }),
        groupId,
        () => deleteCreated('money', partIds),
      )
      pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
      return
    }

    // Money kind (Phase 1 logic, preserved verbatim)
    let ruleId: string | null = null
    if (recurring.enabled) {
      ruleId = crypto.randomUUID()
      const ruleOp = await generateOp({
        entity_kind: 'recurring',
        entity_id: ruleId,
        op_type: 'create',
        payload: {
          amount: final.amount, currency: final.currency, direction: final.direction,
          category_id: final.category_id ?? null,
          description: final.description ?? null,
          period: recurring.period,
          interval_count: recurring.intervalCount,
          anchor_at: final.occurred_at,
          next_due_at: nextDueFromAnchor(final.occurred_at, recurring.period, recurring.intervalCount),
          end_condition_kind: 'never',
          occurrences_so_far: 0,
          is_active: 1,
          account_id: final.account_id ?? null,
        },
        user_id: user.id,
      })
      await applyLocalOp(ruleOp)
    }

    const entryId = crypto.randomUUID()
    const entryOp = await generateOp({
      entity_kind: 'money',
      entity_id: entryId,
      op_type: 'create',
      payload: {
        amount: final.amount, currency: final.currency, direction: final.direction,
        category_id: final.category_id ?? null,
        description: final.description ?? null,
        merchant: final.merchant ?? null,
        tags: final.tags ?? [],
        occurred_at: final.occurred_at,
        source: final.source,
        raw_input: final.raw_input ?? null,
        recurring_rule_id: ruleId,
        receipt_key: final.receipt_key ?? null,
        account_id: final.account_id ?? null,
      },
      user_id: user.id,
    })
    await applyLocalOp(entryOp)
    const shared = final.direction === 'out' ? (final.shared_with ?? []) : []
    if (shared.length) await applyShareChanges(entryId, shared)
    if (final.draftId) await deleteReceiptDraft(final.draftId)
    if (activeTab !== 'money') setTab('money')
    setDraft(null)
    setEditId(null)
    // Undo deletes the entry (its shares stop counting once the entry is gone) and any rule it started.
    announceSaved(
      savedLabel({
        kind: 'money', amount: final.amount, currency: final.currency, direction: final.direction,
        categoryName: final.category_id ? categoryById.get(final.category_id)?.name ?? null : null,
        yourShare: shared.length ? Math.max(0, final.amount - shared.reduce((n, r) => n + (r.amount ?? 0), 0)) : null,
      }),
      entryId,
      async () => {
        await deleteCreated('money', [entryId])
        if (ruleId) await deleteCreated('recurring', [ruleId])
      },
    )
    pushPullOnce({ userId: user.id }).catch(err => console.error('sync', err))
  }

  if (!user) return <p className="p-8 text-sm text-muted-foreground">Loading…</p>

  const captureBusy = draft !== null || parsing || queryPlan !== null
  const filterByCategory = (name: string) => setMoneyFilter(f => ({ ...f, categoryName: name }))
  const moneyFilterCount = [moneyFilter.categoryName, moneyFilter.source, moneyFilter.tag, moneyFilter.direction, moneyFilter.from].filter(Boolean).length
  const taskFilterCount = (taskFilter !== 'open' ? 1 : 0) + (taskProjectId ? 1 : 0) + (taskTag ? 1 : 0)

  return (
    <>
      {/* One Tabs root for the whole page (display: contents, so it adds no box): the desktop tab
          list in the header, the phone dock and the four panels are all part of the same tab set. */}
      <Tabs value={activeTab} onValueChange={v => setTab(v as Tab)} className="contents">
      <AppHeader onSearch={() => setSearchOpen(true)} tabs={<TabBar variant="inline" taskBadgeCount={taskBadgeCount} />} />
      <main className={`mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-5 pt-1 sm:px-6 lg:flex-row lg:items-start lg:gap-14 lg:p-8 ${DOCK_CLEARANCE}`}>
        <div className="flex min-w-0 flex-col gap-8 lg:flex-[999_1_560px] lg:gap-10">

          {showPushNudge && (
            <Alert role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border-0 bg-card py-2.5 pl-4 pr-2.5">
              <AlertDescription className="text-[15px] font-semibold text-foreground">Get a notification when a task is due?</AlertDescription>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  onClick={async () => {
                    setShowPushNudge(false)
                    await db.sync_meta.put({ key: 'push-nudge-shown', value: '1' })
                    await pushSubscribe().catch((err) => console.error('subscribe', err))
                  }}
                >
                  Turn on
                </Button>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    setShowPushNudge(false)
                    await db.sync_meta.put({ key: 'push-nudge-shown', value: '1' })
                  }}
                >
                  Not now
                </Button>
              </div>
            </Alert>
          )}

          <TodayNudge userId={user.id} onGoToTasks={() => setTab('tasks')} />

          <TabsContent value="money" className="flex flex-col gap-8 lg:gap-10">
              <div className="-mx-2 sm:mx-0"><MonthPanel userId={user.id} /></div>
              <GettingStarted userId={user.id} />
              <ReviewQueue userId={user.id} focusId={categorizeId} />
              <div className="lg:hidden">
                <MonthSummary userId={user.id} onSelectCategory={filterByCategory} />
              </div>
              <ListSection
                id="entries"
                title="Entries"
                activeFilters={moneyFilterCount}
                onClearFilters={() => { setMoneyFilter(EMPTY_MONEY_FILTER); setMoneySort('date-desc') }}
                filters={<MoneyControls userId={user.id} filter={moneyFilter} sort={moneySort} onFilter={setMoneyFilter} onSort={setMoneySort} />}
              >
                <MoneyList userId={user.id} onEdit={editMoney} filter={moneyFilter} sort={moneySort} />
              </ListSection>
          </TabsContent>
          <TabsContent value="tasks" className="flex flex-col gap-8 lg:gap-10">
            <div className="-mx-2 sm:mx-0"><TaskSummary userId={user.id} /></div>
            <ListSection
              id="tasks"
              title="Tasks"
              activeFilters={taskFilterCount}
              onClearFilters={() => { setTaskFilter('open'); setTaskProjectId(null); setTaskTag(null); setTaskSort('due') }}
              filters={
                <>
                  <TaskFilter active={taskFilter} onChange={setTaskFilter} />
                  <ProjectPicker userId={user.id} selectedId={taskProjectId} onSelect={setTaskProjectId} noneLabel="All projects" />
                  <TaskTagFilter userId={user.id} selectedTag={taskTag} onChange={setTaskTag} />
                  <SortControl
                    options={[
                      { value: 'due', label: 'Due date' },
                      { value: 'created-desc', label: 'Newest first' },
                      { value: 'created-asc', label: 'Oldest first' },
                      { value: 'priority', label: 'Priority' },
                    ]}
                    value={taskSort}
                    onChange={setTaskSort}
                    label="Sort"
                  />
                </>
              }
            >
              <TaskList userId={user.id} filter={taskFilter} projectId={taskProjectId} tag={taskTag} sort={taskSort} onEdit={editTask} />
            </ListSection>
          </TabsContent>
          <TabsContent value="learning" className="flex flex-col gap-8 lg:gap-10">
            <LearningSummary userId={user.id} />
            <ListSection
              id="learnings"
              title="Learnings"
              activeFilters={selectedLearningTag ? 1 : 0}
              onClearFilters={() => { setSelectedLearningTag(null); setLearningSort('newest') }}
              filters={
                <>
                  <LearningTagFilter userId={user.id} selectedTag={selectedLearningTag} onChange={setSelectedLearningTag} />
                  <SortControl options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]} value={learningSort} onChange={setLearningSort} label="Sort" />
                </>
              }
            >
              <LearningList userId={user.id} selectedTag={selectedLearningTag} sort={learningSort} onEdit={editLearning} />
            </ListSection>
          </TabsContent>
          <TabsContent value="notes">
            <ListSection
              id="notes"
              title="Notes"
              activeFilters={selectedNotesTag ? 1 : 0}
              onClearFilters={() => { setSelectedNotesTag(null); setNotesSort('newest') }}
              filters={
                <>
                  <NotesTagFilter userId={user.id} selectedTag={selectedNotesTag} onChange={setSelectedNotesTag} />
                  <SortControl options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]} value={notesSort} onChange={setNotesSort} label="Sort" />
                </>
              }
            >
              <Input
                type="search"
                aria-label="Search notes"
                value={notesSearchInputValue}
                onChange={e => setNotesSearchInputValue(e.target.value)}
                placeholder="Search notes…"
                className="h-11"
              />
              <NotesList userId={user.id} selectedTag={selectedNotesTag} searchQuery={notesSearchQuery} sort={notesSort} onEdit={editNote} />
            </ListSection>
          </TabsContent>
        </div>

        {/* Side column (desktop). Below `lg` it dissolves (display: contents): the capture form is fixed
            above the dock, whatever it opened moves to the top of the page, and the summary is hidden. */}
        <div className="max-lg:contents lg:flex lg:min-w-0 lg:flex-[1_1_340px] lg:flex-col lg:gap-10">
          <div className="max-lg:contents lg:flex lg:flex-col lg:gap-5">
            {/* The capture field: notes, tasks and expenses. On the phone it is fixed above the dock, so it
                is one tap away on every tab; on desktop it heads the side column. Voice, receipt,
                "by hand" and help are a quiet row under it (behind the + button on the phone). */}
            <form
              onSubmit={(e) => { e.preventDefault(); parseText() }}
              className={cn(
                'z-30 bg-background max-lg:fixed max-lg:inset-x-0 max-lg:px-3 max-lg:pt-3',
                captureTyping ? 'max-lg:bottom-0 max-lg:pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]' : ABOVE_DOCK,
              )}
            >
              <div className="mx-auto flex w-full max-w-xl flex-col gap-2 lg:max-w-none lg:gap-2.5">
                <h2 className="hidden text-[17px] font-bold lg:block">Add something</h2>
                <Label htmlFor="capture-input" className="sr-only">Add a note, task or expense</Label>
                <div className="flex items-center gap-2 lg:gap-1 lg:rounded-2xl lg:bg-card lg:p-1 lg:has-[input:focus-visible]:ring-3 lg:has-[input:focus-visible]:ring-ring/50">
                  <div className="flex min-w-0 flex-1 items-center rounded-[14px] bg-card max-lg:has-[input:focus-visible]:ring-3 max-lg:has-[input:focus-visible]:ring-ring/50">
                    <Input
                      id="capture-input"
                      ref={captureInputRef}
                      value={text}
                      onChange={e => { setText(e.target.value); if (captureNotice) setCaptureNotice(null) }}
                      onFocus={onCaptureFocus}
                      onBlur={onCaptureBlur}
                      placeholder="A note, task or expense"
                      autoComplete="off"
                      enterKeyHint="send"
                      disabled={captureBusy}
                      className="h-12 flex-1 border-0 bg-transparent px-4 text-base focus-visible:border-transparent focus-visible:ring-0 lg:h-11 lg:pl-3"
                    />
                    {/* The "/" shortcut is a keyboard thing: hint it on desktop only, and only while the field is empty. */}
                    {!text && !captureBusy && <Kbd className="mr-2 hidden lg:inline-flex" aria-hidden>/</Kbd>}
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      aria-label="More ways to add"
                      aria-expanded={toolsOpen}
                      aria-controls="capture-tools"
                      onClick={() => setToolsOpen(o => !o)}
                      className="shrink-0 text-muted-foreground hover:bg-transparent hover:text-foreground lg:hidden"
                    >
                      <Plus className={cn('size-5 transition-transform motion-reduce:transition-none', toolsOpen && 'rotate-45')} aria-hidden />
                    </Button>
                  </div>
                  <Button type="submit" size="icon" aria-label="Add" aria-busy={parsing} disabled={captureBusy || !text.trim()} className="shrink-0">
                    {parsing
                      ? <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
                      : <ArrowUp className="size-5" aria-hidden />}
                  </Button>
                </div>
                <div id="capture-tools" className={cn('min-w-0 items-center gap-1 lg:-ml-2.5 lg:flex', toolsOpen ? 'flex' : 'hidden')}>
                  <VoiceRecorder
                    compact
                    disabled={captureBusy}
                    onParsed={handleVoiceParsed}
                  />
                  <ReceiptButton
                    disabled={captureBusy}
                    onParsed={(payload, previewUrl) => {
                      setDraft({ ...(payload as unknown as ChipDraft), receiptPreviewUrl: previewUrl } as ChipDraft)
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label="Add an entry by hand"
                    disabled={captureBusy}
                    onClick={() => setDraft(blankDraftForKind(tabKind(), prefs.primary_currency ?? 'INR', new Date().toISOString()))}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <PenLine className="size-5" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label="What can I capture?"
                    aria-expanded={showHelp}
                    disabled={captureBusy}
                    onClick={() => setShowHelp(s => !s)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <CircleHelp className="size-5" aria-hidden />
                  </Button>
                </div>
                {/* Mounted up front, so screen readers hear the text when it appears. */}
                <p role="status" className="px-1 text-[13px] font-medium text-warning empty:hidden lg:px-0">{!online && 'Offline: saved on this device'}</p>
                {/* The visible "waiting to send" line sits with the results, which hide when empty; this is its announcement. */}
                <p aria-live="polite" className="sr-only">{queuedCount > 0 && `${queuedCount} capture${queuedCount === 1 ? '' : 's'} waiting to send`}</p>
                <p className="hidden text-[13px] text-muted-foreground lg:block">Money from your bank emails is added for you.</p>
              </div>
            </form>

              <div ref={captureResultRef} className="flex scroll-mt-4 flex-col gap-4 empty:hidden max-lg:order-first lg:scroll-mt-6">
              {captureNotice && !draft && (
                <Alert className="flex flex-col gap-3 rounded-2xl border-0 bg-card p-4 sm:flex-row sm:items-center lg:flex-col lg:items-stretch">
                  <AlertDescription className="flex-1 text-foreground">
                    {captureNotice === 'unplaced' ? 'I couldn’t tell what that is.'
                      : captureNotice === 'rate_limited' ? 'That’s a lot of captures in a minute. Wait a moment, or add this one by hand.'
                      : 'Couldn’t reach the AI just now.'}{' '}
                    <span className="text-muted-foreground">Try “spent 80 on chai”, “remind me to call mom at 6” or “note: the wifi password is on the router”.</span>
                  </AlertDescription>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={addManually}>Add it manually</Button>
                    <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setCaptureNotice(null)}><X className="size-4" aria-hidden /></Button>
                  </div>
                </Alert>
              )}

              {queuedCount > 0 && (
                <p className="text-[13px] text-muted-foreground">
                  {queuedCount} capture{queuedCount === 1 ? '' : 's'} waiting to send
                </p>
              )}

              {draft && (
                <div ref={chipRef} className="contents">
                <ConfirmationChip
                  userId={user.id}
                  draft={draft}
                  categoryById={categoryById}
                  onConfirm={confirmEntry}
                  mode={editId ? 'edit' : 'create'}
                  onCancel={() => {
                    if (draft?.kind === 'money' && draft.draftId) deleteReceiptDraft(draft.draftId).catch(console.error)
                    setDraft(null)
                    setEditId(null)
                  }}
                />
                </div>
              )}

              {assistantPlan && (
                <PlanAnswerCard key={planNonce} userId={user.id} plan={assistantPlan} source={planSource} onDismiss={dismissPlan} />
              )}
              {queryPlan && queryPlan.kind === 'query_money' && (
                <QueryAnswerCard userId={user.id} plan={queryPlan} onResult={handleAnswerResult} onDismiss={dismissQuery} />
              )}
              {queryPlan && queryPlan.kind === 'query_task' && (
                <QueryTaskListAnswer userId={user.id} plan={queryPlan} onResult={handleAnswerResult} onDismiss={dismissQuery} />
              )}
              {queryPlan && queryPlan.kind === 'query_learning' && (
                <QueryLearningListAnswer userId={user.id} plan={queryPlan} onResult={handleAnswerResult} onDismiss={dismissQuery} />
              )}
              {queryPlan && queryPlan.kind === 'query_notes' && (
                <QueryNotesListAnswer userId={user.id} plan={queryPlan} onResult={handleAnswerResult} onDismiss={dismissQuery} />
              )}

              {showHelp && !draft && !queryPlan && !assistantPlan && (
                <HelpCard
                  onPick={(p) => {
                    setShowHelp(false)
                    setText(p)
                    captureInputRef.current?.focus()
                  }}
                  onDismiss={() => setShowHelp(false)}
                />
              )}
              </div>

          </div>

          {(activeTab === 'money' || activeTab === 'notes') && (
            <aside className="hidden min-w-0 lg:block" aria-label={activeTab === 'money' ? 'Money overview' : 'Summary'}>
              {activeTab === 'money' && <MoneyOverview userId={user.id} onSelectCategory={filterByCategory} withDigest />}
              {activeTab === 'notes' && <NotesSummary userId={user.id} />}
            </aside>
          )}
        </div>
      </main>

      {/* Phone + tablet dock (desktop has the same tabs in the header). */}
      <div className="lg:hidden">
        <TabBar variant="dock" taskBadgeCount={taskBadgeCount} hidden={captureTyping} />
      </div>
      </Tabs>

      {searchOpen && (
        <GlobalSearch
          userId={user.id}
          onClose={() => setSearchOpen(false)}
          onSelect={(kind, id) => { setSearchOpen(false); setTab(kind); setFocusId(id) }}
        />
      )}
    </>
  )
}

// AppPageInner reads the URL via useTabState → useSearchParams, which makes it a
// CSR-bailout component. `next build` requires such a component to sit under a
// Suspense boundary during static prerender of /app — without this wrapper the
// route fails to build and the Cloudflare deploy fails. (Missed until now
// because the gate ran typecheck/lint/test but never `next build`.)
type SettleSharePayload = { kind: 'settle_share'; person_id: string | null; person_name: string; amount: number; currency: string }
function isSettleSharePayload(p: unknown): p is SettleSharePayload {
  return typeof p === 'object' && p !== null && (p as { kind?: unknown }).kind === 'settle_share'
}

export default function AppPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Loading…</div>}>
      <UndoProvider>
        <AppPageInner />
      </UndoProvider>
    </Suspense>
  )
}
