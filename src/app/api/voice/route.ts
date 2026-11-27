import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { getSession } from '@/lib/auth'
import { createDb } from '@/lib/db'
import { captureCategories } from '@/lib/capture-categories'
import { matchPeople } from '@/lib/people-match'
import { isDemoMode } from '@/lib/demo'
import { makeGroqClient } from '@/lib/agents/llm-client'
import { groqWhisper } from '@/lib/agents/whisper'
import { routeIntent } from '@/lib/agents/router'
import { parseAssistantPlan } from '@/lib/agents/plan-agent'
import { AI_RATE_RULES, consumeRateLimit } from '@/lib/rate-limit'
import { sniffAudioType } from '@/lib/audio-format'

// Far above a capture's few seconds of audio, well under Whisper's 25 MB limit.
const MAX_AUDIO_BYTES = 10 * 1024 * 1024
import { parseMoneyEntry } from '@/lib/agents/money-agent'
import { parseTaskEntry } from '@/lib/agents/task-agent'
import { parseLearning } from '@/lib/agents/learning-agent'
import { parseNote } from '@/lib/agents/note-agent'
import { parseMoneyQuery } from '@/lib/agents/query-money-agent'
import { parseTaskQuery } from '@/lib/agents/query-task-agent'
import { parseLearningQuery } from '@/lib/agents/query-learning-agent'
import { parseNotesQuery } from '@/lib/agents/query-notes-agent'

export const dynamic = 'force-dynamic'

async function loadUserPrefs(db: ReturnType<typeof createDb>, userId: string) {
  const row = await db
    .selectFrom('user_prefs')
    .where('user_id', '=', userId)
    .selectAll()
    .executeTakeFirst()
  return {
    primary_currency: row?.primary_currency ?? 'INR',
    tz: row?.tz ?? 'Asia/Kolkata',
  }
}

export async function POST(req: Request) {
  const session = await getSession(req)
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const userId = session.user.id

  // Voice transcription is a real Groq (Whisper) call — never run it in the
  // public demo (shared quota). The mic is also hidden client-side in demo mode.
  if (isDemoMode(getCloudflareContext().env as { DEMO_MODE?: string })) {
    return NextResponse.json({ transcript: '', intent: null, confidence: 0, payload: null, demoLimited: true })
  }

  const formData = await req.formData().catch(() => null)
  if (!formData) return NextResponse.json({ error: 'expected multipart/form-data' }, { status: 400 })
  const audio = formData.get('audio')
  if (!(audio instanceof Blob)) return NextResponse.json({ error: 'audio blob missing' }, { status: 400 })
  if (audio.size > MAX_AUDIO_BYTES) return NextResponse.json({ error: 'audio too large' }, { status: 413 })
  // Only audio goes on to Whisper (a paid call): the first bytes decide, not the declared type.
  const container = sniffAudioType(new Uint8Array(await audio.slice(0, 12).arrayBuffer()))
  if (!container) return NextResponse.json({ error: 'unsupported audio format' }, { status: 415 })
  // Preserve the client's extension (voice.mp4 on iOS, voice.webm on desktop) so
  // Whisper detects the container from the name; without a name, use the sniffed one.
  const audioFilename = audio instanceof File && audio.name ? audio.name : `voice.${container}`

  const { env } = getCloudflareContext()
  const apiKey = (env as { GROQ_API_KEY?: string }).GROQ_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'groq_not_configured' }, { status: 500 })
  const groq = makeGroqClient(apiKey)

  const d1 = (env as { DB: D1Database }).DB
  const db = createDb(d1)
  const limit = await consumeRateLimit(db, `ai:voice:${userId}`, AI_RATE_RULES.voice)
  if (!limit.allowed) {
    return NextResponse.json({ error: 'rate_limited', retry_after: limit.retryAfter }, { status: 429, headers: { 'retry-after': String(limit.retryAfter) } })
  }
  const prefs = await loadUserPrefs(db, userId)

  // Fetch categories (needed for log_money path; harmless on log_task path)
  // One live category per name and kind, chosen the same way every time
  // (see capture-categories.ts), so the AI's pick always maps to the same id.
  const cats = captureCategories(await db
    .selectFrom('categories')
    .where('user_id', '=', userId)
    .where('is_archived', '=', 0)
    .where('deleted_at', 'is', null)
    .select(['id', 'name', 'kind', 'created_at'])
    .execute(), userId)

  // Active people, so "rent 20000 split with Arun" pre-fills Arun on the chip.
  const people = await db
    .selectFrom('people')
    .where('user_id', '=', userId)
    .where('is_archived', '=', 0)
    .where('deleted_at', 'is', null)
    .select(['id', 'name'])
    .execute()

  // Active account names, for plans ("move every Uber ride to HDFC").
  const accountNames = (await db
    .selectFrom('accounts')
    .where('user_id', '=', userId)
    .where('is_archived', '=', 0)
    .where('deleted_at', 'is', null)
    .select(['name'])
    .execute()).map(a => a.name)

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder()
      const send = (event: object) => controller.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`))

      try {
        send({ step: 'transcribing' })
        const { transcript } = await groqWhisper({ client: groq, blob: audio, filename: audioFilename })
        send({ step: 'transcript', text: transcript })

        const mode = new URL(req.url).searchParams.get('mode')
        if (mode === 'transcribe') return   // the `finally` closes the stream; closing twice errors it (#13)

        send({ step: 'parsing' })
        const router = await routeIntent({ client: groq, text: transcript })

        const nowIso = new Date().toISOString()

        if (router.intent === 'log_money') {
          const payload = await parseMoneyEntry({
            client: groq,
            text: transcript,
            categories: cats.map(c => ({ name: c.name, kind: c.kind as 'spend' | 'income' })),
            nowIso,
            userTz: prefs.tz,
            defaultCurrency: prefs.primary_currency,
          })
          const matchedCat = cats.find(
            c => c.name === payload.category_name && c.kind === (payload.direction === 'out' ? 'spend' : 'income'),
          )
          send({
            step: 'payload',
            intent: 'log_money',
            transcript,
            payload: {
              kind: 'money',
              amount: payload.amount,
              currency: payload.currency,
              direction: payload.direction,
              category_id: matchedCat?.id ?? null,
              description: payload.description,
              occurred_at: payload.occurred_at,
              source: 'voice',
              raw_input: transcript,
              shared_with: payload.direction === 'out' ? matchPeople(payload.shared_with ?? [], people) : [],
            },
          })
        } else if (router.intent === 'log_task') {
          const payload = await parseTaskEntry({
            client: groq,
            text: transcript,
            nowIso,
            userTz: prefs.tz,
          })
          send({
            step: 'payload',
            intent: 'log_task',
            transcript,
            payload: {
              kind: 'task',
              title: payload.title,
              due_at: payload.due_at,
              priority: payload.priority,
              completed_at: null,
              source: 'voice',
              raw_input: transcript,
            },
          })
        } else if (router.intent === 'log_learning') {
          const payload = await parseLearning({
            client: groq,
            text: transcript,
          })
          send({
            step: 'payload',
            intent: 'log_learning',
            transcript,
            payload: {
              kind: 'learning',
              text: payload.text,
              tags: payload.tags,
              attribution: payload.attribution ?? null,
              occurred_at: nowIso,
              source: 'voice',
            },
          })
        } else if (router.intent === 'log_note') {
          const payload = await parseNote({
            client: groq,
            text: transcript,
          })
          send({
            step: 'payload',
            intent: 'log_note',
            transcript,
            payload: {
              kind: 'note',
              body: transcript,
              title: payload.title ?? null,
              tags: payload.tags,
              occurred_at: nowIso,
              source: 'voice',
            },
          })
        } else if (router.intent === 'assistant_plan') {
          // Only a client that says it can run plans gets one (older cached app versions can't).
          const supportsPlans = new URL(req.url).searchParams.get('supports')?.split(',').includes('assistant_plan')
          const plan = !supportsPlans ? null : await parseAssistantPlan({
            client: groq,
            text: transcript,
            categories: cats.map(c => ({ name: c.name, kind: c.kind as 'spend' | 'income' })),
            accounts: accountNames,
            people: people.map(p => p.name),
            nowIso,
            userTz: prefs.tz,
          }).catch(err => { console.error('assistant_plan', err); return null })
          send({ step: 'payload', intent: 'assistant_plan', transcript, payload: plan ? { kind: 'assistant_plan', steps: plan.steps } : null })
        } else if (router.intent === 'query_money') {
          const plan = await parseMoneyQuery({
            client: groq,
            text: transcript,
            categories: cats.map(c => ({ name: c.name, kind: c.kind as 'spend' | 'income' })),
            nowIso,
            userTz: prefs.tz,
          })
          send({ step: 'payload', intent: 'query_money', transcript, payload: {
            kind: 'query_money', direction: plan.direction, category_name: plan.category_name,
            mode: plan.mode, bucket: plan.bucket, period: plan.period,
          } })
        } else if (router.intent === 'query_task') {
          const plan = await parseTaskQuery({ client: groq, text: transcript, nowIso, userTz: prefs.tz })
          send({ step: 'payload', intent: 'query_task', transcript, payload: {
            kind: 'query_task', status: plan.status, period: plan.period,
          } })
        } else if (router.intent === 'query_learning') {
          const plan = await parseLearningQuery({ client: groq, text: transcript, nowIso, userTz: prefs.tz })
          send({ step: 'payload', intent: 'query_learning', transcript, payload: {
            kind: 'query_learning', search: plan.search, tags: plan.tags, period: plan.period,
          } })
        } else if (router.intent === 'query_notes') {
          const plan = await parseNotesQuery({ client: groq, text: transcript, nowIso, userTz: prefs.tz })
          send({ step: 'payload', intent: 'query_notes', transcript, payload: {
            kind: 'query_notes', search: plan.search, tags: plan.tags, period: plan.period,
          } })
        } else {
          // chat — no actionable payload
          send({ step: 'payload', intent: router.intent, transcript, payload: null })
        }
      } catch (err) {
        // The cause stays in the server log; the client shows a plain message.
        console.error('/api/voice', err)
        send({ step: 'error', message: 'Couldn’t process that recording. Try again.' })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
    },
  })
}
