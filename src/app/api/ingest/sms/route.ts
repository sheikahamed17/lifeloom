import { fillFromAlert, pickTwin, twinWindow, type TwinLike } from '@/lib/recur-twin'
import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { createDb } from '@/lib/db'
import { isDemoMode } from '@/lib/demo'
import { makeGroqClient } from '@/lib/agents/llm-client'
import { parseSms } from '@/lib/agents/sms-agent'
import { parseIngestToken, hashSecret } from '@/lib/ingest-token'
import { smsToMoneyPayload, smsEntityId, smsOpId } from '@/lib/sms-ingest'
import { serverHlcFor } from '@/lib/server-hlc'
import { materializeRow } from '@/lib/materialize'
import { ingestNotification } from '@/lib/ingest-notification'
import { sendPushToUser } from '@/lib/web-push'
import { vapidEnv } from '@/lib/vapid-env'
import { matchAccountFromText, type MatchableAccount } from '@/lib/account-match'
import { ruleCategory } from '@/lib/category-rules'
import { INGEST_RATE_RULES, consumeRateLimit, ingestIpAllowed, type RateLimitBinding } from '@/lib/rate-limit'
import type { Op } from '@/types/ops'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const parsed = parseIngestToken(token)
  if (!parsed) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  const { env } = getCloudflareContext()
  const cfEnv = env as { DB: D1Database; DEMO_MODE?: string; GROQ_API_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_PUBLIC_KEY?: string; INGEST_IP_LIMIT?: RateLimitBinding }
  // Per IP, before the token lookup below reads D1 (src/lib/rate-limit.ts).
  if (!(await ingestIpAllowed(cfEnv.INGEST_IP_LIMIT, req.headers.get('cf-connecting-ip')))) {
    return NextResponse.json({ error: 'rate_limited', retry_after: 60 }, { status: 429, headers: { 'retry-after': '60' } })
  }
  // Email/SMS auto-ingest into a shared public database is a content-injection
  // vector — disabled in demo mode.
  if (isDemoMode(cfEnv)) return NextResponse.json({ error: 'disabled_in_demo' }, { status: 403 })
  const db = createDb(cfEnv.DB)

  const prefs = await db.selectFrom('user_prefs').where('user_id', '=', parsed.userId).selectAll().executeTakeFirst()
  if (!prefs?.sms_ingest_token_hash || (await hashSecret(parsed.secret)) !== prefs.sms_ingest_token_hash) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }
  const userId = parsed.userId

  // Before the body is read and before any Groq call: a leaked token can't
  // spend the AI quota or flood entries.
  for (const [name, rule] of Object.entries(INGEST_RATE_RULES)) {
    const limit = await consumeRateLimit(db, `ingest:${name}:${userId}`, rule)
    if (!limit.allowed) {
      return NextResponse.json({ error: 'rate_limited', retry_after: limit.retryAfter }, { status: 429, headers: { 'retry-after': String(limit.retryAfter) } })
    }
  }

  let body: { text?: unknown; source?: unknown; dryRun?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }) }
  const text = (typeof body.text === 'string' ? body.text.trim() : '').slice(0, 4000)
  if (!text) return NextResponse.json({ error: 'missing text' }, { status: 400 })
  const source = body.source === 'email' ? 'email' : 'sms'
  const dryRun = body.dryRun === true

  if (!cfEnv.GROQ_API_KEY) return NextResponse.json({ error: 'no parser' }, { status: 503 })
  const client = makeGroqClient(cfEnv.GROQ_API_KEY)

  const nowIso = new Date().toISOString()
  const primary = prefs.primary_currency ?? 'INR'
  let agentOut
  try {
    agentOut = await parseSms({ client, text, defaultCurrency: primary })
  } catch (err) {
    // Groq rate-limit (429) / transient error / invalid response: fail RETRYABLE
    // (503), never 500 — the forwarder (Apps Script / Shortcut) retries next tick.
    console.error('sms-ingest parse error', err)
    return NextResponse.json({ error: 'parse failed, retry later' }, { status: 503 })
  }
  const payload = smsToMoneyPayload(agentOut, primary, nowIso, text, source)

  if (payload) {
    // Account auto-match is BEST-EFFORT enrichment — it must never fail the core
    // ingest (recording the transaction). A transient D1 error on the accounts
    // query just leaves the entry untagged (account_id null), same as no match.
    try {
      const accts = await db.selectFrom('accounts')
        .where('user_id', '=', userId).where('deleted_at', 'is', null)
        .selectAll().execute()
      payload.account_id = matchAccountFromText(text, accts as unknown as MatchableAccount[])
    } catch (err) {
      console.warn('sms-ingest account match skipped', err)
    }
  }

  // "Always file INDBAZAAR under Groceries": a rule the owner turned on files the
  // entry as it arrives. Best-effort like the account match: a failed lookup
  // leaves it unfiled, and it waits in Needs you as before.
  let filedUnder: string | null = null
  if (payload?.merchant) {
    try {
      const cats = await db.selectFrom('categories')
        .where('user_id', '=', userId).where('deleted_at', 'is', null).where('is_archived', '=', 0)
        .where('match_merchants', 'is not', null)
        .select(['id', 'name', 'kind', 'sort_order', 'match_merchants']).execute()
      const rule = ruleCategory(payload.merchant, payload.direction, cats)
      if (rule) { payload.category_id = rule.id; filedUnder = rule.name }
    } catch (err) {
      console.warn('sms-ingest category rule skipped', err)
    }
  }

  // Token-gated dry-run: return exactly what the parser extracted, write NO op.
  if (dryRun) return NextResponse.json({ ok: true, dryRun: true, agentOut, payload })
  if (!payload) return NextResponse.json({ ok: true, added: false })

  const opId = await smsOpId(userId, text)
  const dup = await db.selectFrom('op_log').where('id', '=', opId).select('id').executeTakeFirst()
  if (dup) return NextResponse.json({ ok: true, added: false })

  // The same payment a recurring rule already recorded (an EMI, rent): the alert
  // fills in that entry instead of adding a second one. Best-effort: a failed
  // lookup just adds the entry as before.
  try {
    const win = twinWindow(payload.occurred_at)
    const candidates = await db.selectFrom('money_entries')
      .where('user_id', '=', userId).where('deleted_at', 'is', null)
      .where('source', '=', 'recurring').where('raw_input', 'is', null)
      .where('direction', '=', payload.direction).where('amount', '=', payload.amount).where('currency', '=', payload.currency)
      .where('occurred_at', '>=', win.from).where('occurred_at', '<=', win.to)
      .select(['id', 'amount', 'currency', 'direction', 'occurred_at', 'account_id', 'merchant', 'category_id', 'deleted_at'])
      .execute()
    const twin = pickTwin(candidates as unknown as (TwinLike & { merchant: string | null; category_id: string | null })[], payload)
    if (twin) {
      const fill: Op = {
        id: opId,   // the alert's own id, so a resend is still caught by the check above
        hlc: serverHlcFor(new Date().toISOString()),   // fresh: the parse above can take seconds
        device_id: 'sms-ingest',
        user_id: userId,
        entity_kind: 'money',
        entity_id: twin.id,
        op_type: 'update',
        payload: fillFromAlert(twin, { raw_input: payload.raw_input ?? text, merchant: payload.merchant, account_id: payload.account_id, category_id: payload.category_id }),
        schema_version: 1,
      }
      await db.insertInto('op_log').values({
        id: fill.id, user_id: fill.user_id, hlc: fill.hlc, device_id: fill.device_id,
        entity_kind: fill.entity_kind, entity_id: fill.entity_id, op_type: fill.op_type,
        payload: JSON.stringify(fill.payload), schema_version: fill.schema_version, applied_at: Date.now(),
      }).onConflict(oc => oc.column('id').doNothing()).execute()
      try { await materializeRow(db, fill, userId) } catch (err) { console.error('sms-ingest twin materialize failed', err) }
      return NextResponse.json({ ok: true, added: false, matched: true })
    }
  } catch (err) {
    console.warn('sms-ingest twin check skipped', err)
  }

  const op: Op = {
    id: opId,
    hlc: serverHlcFor(nowIso),
    device_id: 'sms-ingest',
    user_id: userId,
    entity_kind: 'money',
    entity_id: await smsEntityId(userId, text),
    op_type: 'create',
    payload: payload as unknown as Record<string, unknown>,
    schema_version: 1,
  }
  // on-conflict-do-nothing: a concurrent duplicate POST (both past the dup-check
  // above before either inserts) must not throw a PK violation — the deterministic
  // op.id makes the second insert a no-op, keeping the endpoint idempotent.
  await db.insertInto('op_log').values({
    id: op.id, user_id: op.user_id, hlc: op.hlc, device_id: op.device_id,
    entity_kind: op.entity_kind, entity_id: op.entity_id, op_type: op.op_type,
    payload: JSON.stringify(op.payload), schema_version: op.schema_version, applied_at: Date.now(),
  }).onConflict(oc => oc.column('id').doNothing()).execute()
  // Best-effort, like /api/sync: the op_log row above IS the entry (clients sync
  // from it; Settings → Rebuild re-projects). A projection failure here used to
  // 500 the request after recording the op, so the forwarder's retry hit the
  // dedup check and the categorize push below was never sent.
  try {
    await materializeRow(db, op, userId)
  } catch (err) {
    console.error('sms-ingest materialize failed', err)
  }

  // Per-entry categorize push (added:true path only — never dedup/non-txn/dryRun).
  // Best-effort: a push failure must not fail the ingest, the entry already exists.
  try {
    const note = ingestNotification(
      { amount: payload.amount, currency: payload.currency, direction: payload.direction, merchant: payload.merchant ?? null, filedUnder },
      op.entity_id,
    )
    await db.insertInto('push_notifications').values({
      id: `ingest-${op.id}`, user_id: userId,
      title: note.title, body: note.body, url: note.url,
      created_at: nowIso, read_at: null,
    }).onConflict(oc => oc.column('id').doNothing()).execute()
    await sendPushToUser(db, vapidEnv(cfEnv), userId)
  } catch (err) {
    console.error('sms-ingest push failed', err)
  }

  return NextResponse.json({ ok: true, added: true })
}
