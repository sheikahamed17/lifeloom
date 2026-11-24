// Demo-mode helpers.
//
// DEMO_MODE turns a deployment into a PUBLIC, SHARED, read-mostly demo: every
// visitor is auto-authenticated as ONE fixed demo user and sees/edits the SAME
// shared data — this is NOT per-visitor isolated. That's why the reset cron
// (src/app/api/cron/demo-reset) wipes and reseeds that single shared account on
// a schedule. DEMO_MODE defaults to OFF everywhere except the demo deployment's
// own wrangler.demo.toml (`DEMO_MODE = "true"`), so production and every
// self-hoster's instance are completely unaffected.

import type { Period } from '@/lib/query-plans'

export const DEMO_RESET_HOURS = 4

/** True only when the deployment's env sets DEMO_MODE truthy. */
export function isDemoMode(env: { DEMO_MODE?: string | boolean | null } | null | undefined): boolean {
  const v = env?.DEMO_MODE
  return v === 'true' || v === true
}

/**
 * The single fixed demo user every visitor is authenticated as. Deterministic
 * id so the seed, the reset cron, and the auto-auth all agree without a lookup.
 */
export const DEMO_USER = {
  id: 'demo-user',
  email: 'demo@lifeloom.local',
  name: 'Demo',
} as const

/** Suggested "try me" inputs the demo capture box surfaces. Each has a canned
 *  result below, so AI features work with ZERO Groq quota (the key is shared
 *  with production). */
export const DEMO_EXAMPLES = [
  'lunch 240',
  'coffee 120',
  'finish the report by friday',
  'idea: try deploying my own Lifeloom',
  'total spend this month',
  "what's overdue?",
  'rent 20000 split with Arun',
  'Arun paid me 10000',
  'File BookNook under Shopping and show my shopping budget',
  'BookNook was for Arun, he owes all of it, and remind me to ask him on Sunday',
] as const

export type AgentResponse = {
  transcript: string
  intent: string | null
  confidence: number
  payload: Record<string, unknown> | null
  demoLimited?: boolean
}

type Cat = { id: string; name: string; kind: 'spend' | 'income' }
type Person = { id: string; name: string }

// Each canned phrase maps to the SAME response shape /api/agent produces, built
// from the request's live categories + timestamp so it drops straight into the
// existing confirmation-chip / query-answer UI.
/** The coming Sunday (never today) at 09:00 IST, as ISO UTC (03:30Z). */
function comingSunday(nowIso: string): string {
  const d = new Date(nowIso)
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay() || 7))
  d.setUTCHours(3, 30, 0, 0)
  return d.toISOString()
}

const CANNED: Record<string, (cats: Cat[], nowIso: string, people: Person[]) => AgentResponse> = {
  // Stage 3: a spend paid for someone, what they owe now, and a reminder.
  'booknook was for arun, he owes all of it, and remind me to ask him on sunday': (_cats, nowIso) => ({
    transcript: 'BookNook was for Arun, he owes all of it, and remind me to ask him on Sunday', intent: 'assistant_plan', confidence: 0.92,
    payload: {
      kind: 'assistant_plan',
      steps: [
        { id: 's1', op: 'find_money', where: { text_any: ['booknook'], direction: 'out' } },
        { id: 's2', op: 'paid_for', entries: '$s1', person: 'Arun', portion: 'all' },
        { id: 's3', op: 'owed', person: 'Arun' },
        { id: 's4', op: 'create_task', title: 'Ask Arun about BookNook', due: comingSunday(nowIso) },
        { id: 's5', op: 'say', text: '{s2.summary}. {s3.summary}. {s4.summary}.' },
      ],
    },
  }),
  // A multi-step plan: the seeded BOOKNOOK import is waiting in Needs you with no
  // category, and Shopping has a budget, so the preview has one change to show.
  'file booknook under shopping and show my shopping budget': () => ({
    transcript: 'File BookNook under Shopping and show my shopping budget', intent: 'assistant_plan', confidence: 0.94,
    payload: {
      kind: 'assistant_plan',
      steps: [
        { id: 's1', op: 'find_money', where: { needs_review: true, text_any: ['booknook'], direction: 'out' } },
        { id: 's2', op: 'set_category', entries: '$s1', category: 'Shopping' },
        { id: 's3', op: 'budget_status', category: 'Shopping' },
        { id: 's4', op: 'say', text: '{s2.summary}. {s3.summary}.' },
      ],
    },
  }),
  'lunch 240': (cats, nowIso) => moneyDraft('lunch 240', 24000, 'Dining', 'Lunch', cats, nowIso),
  'coffee 120': (cats, nowIso) => moneyDraft('coffee 120', 12000, 'Dining', 'Coffee', cats, nowIso),
  'finish the report by friday': (_cats, _nowIso) => ({
    transcript: 'finish the report by friday', intent: 'log_task', confidence: 0.95,
    payload: { kind: 'task', title: 'Finish the report', due_at: null, priority: 'normal', completed_at: null, source: 'manual', raw_input: 'finish the report by friday' },
  }),
  'idea: try deploying my own lifeloom': (_cats, nowIso) => ({
    transcript: 'idea: try deploying my own Lifeloom', intent: 'log_note', confidence: 0.95,
    payload: { kind: 'note', body: 'idea: try deploying my own Lifeloom', title: 'Deploy my own Lifeloom', tags: ['ideas'], occurred_at: nowIso, source: 'manual' },
  }),
  'total spend this month': (_cats, nowIso) => ({
    transcript: 'total spend this month', intent: 'query_money', confidence: 0.95,
    payload: { kind: 'query_money', direction: 'out', category_name: null, mode: 'total', period: thisMonthPeriod(nowIso) },
  }),
  "what's overdue?": (_cats, _nowIso) => ({
    transcript: "what's overdue?", intent: 'query_task', confidence: 0.95,
    payload: { kind: 'query_task', status: 'overdue', period: null },
  }),
  // Shared expenses: the seed holds a person "Arun" with one outstanding half-rent
  // share, so the second phrase has exactly one debt to settle.
  'rent 20000 split with arun': (cats, nowIso, people) => {
    const draft = moneyDraft('rent 20000 split with Arun', 2000000, 'Housing', 'Rent', cats, nowIso)
    const arun = people.find(p => p.name.toLowerCase() === 'arun')
    return { ...draft, payload: { ...draft.payload, shared_with: [{ person_id: arun?.id ?? null, name: arun?.name ?? 'Arun', amount: null }] } }
  },
  'arun paid me 10000': (_cats, _nowIso, people) => {
    const arun = people.find(p => p.name.toLowerCase() === 'arun')
    return {
      transcript: 'Arun paid me 10000', intent: 'settle_share', confidence: 0.95,
      payload: { kind: 'settle_share', person_id: arun?.id ?? null, person_name: arun?.name ?? 'Arun', amount: 1000000, currency: 'INR' },
    }
  },
}

/**
 * The calendar month containing `nowIso`, as the UTC bounds the real money
 * query agent returns for "this month". A money query plan REQUIRES a period
 * (`QueryMoneyPlan.period` is non-nullable and the answer card filters on it),
 * so the canned plan must carry one like a Groq-built plan would.
 */
export function thisMonthPeriod(nowIso: string): Period {
  const now = new Date(nowIso)
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return { from: from.toISOString(), to: to.toISOString(), label: 'this month' }
}

function moneyDraft(raw: string, amount: number, categoryName: string, description: string, cats: Cat[], nowIso: string): AgentResponse {
  const cat = cats.find(c => c.name === categoryName && c.kind === 'spend')
  return {
    transcript: raw, intent: 'log_money', confidence: 0.95,
    payload: { kind: 'money', amount, currency: 'INR', direction: 'out', category_id: cat?.id ?? null, description, occurred_at: nowIso, source: 'manual', raw_input: raw },
  }
}

/**
 * Canned agent result for a suggested demo phrase, or null when the input isn't
 * one of the examples (caller then returns a friendly demo-limited response).
 * Matching is case- and whitespace-insensitive.
 */
export function cannedAgentResponse(text: string, categories: Cat[], nowIso: string, people: Person[] = []): AgentResponse | null {
  const key = text.trim().toLowerCase().replace(/\s+/g, ' ')
  const build = CANNED[key]
  return build ? build(categories, nowIso, people) : null
}

/** The response for AI input outside the suggested examples. */
export function demoLimitedResponse(text: string): AgentResponse {
  return { transcript: text, intent: null, confidence: 0, payload: null, demoLimited: true }
}
