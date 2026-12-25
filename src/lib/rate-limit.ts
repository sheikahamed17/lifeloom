import { sql, type Kysely } from 'kysely'
import type { DB } from '@/lib/db'

/**
 * Fixed-window rate limiting backed by D1 (`rate_limits`, migration 0032), so
 * every Worker isolate shares one count. One atomic upsert per check. Used by
 * Better Auth (as its customStorage) and by the app's AI endpoints.
 *
 * Fails OPEN: if D1 errors, the request is allowed and the error logged. A
 * rate limiter must never be the thing that locks the owner out of their app.
 */

export type RateRule = { window: number; max: number }   // window in seconds
export type RateDecision = { allowed: boolean; retryAfter: number | null }

const DAY_MS = 24 * 60 * 60 * 1000

export async function consumeRateLimit(db: Kysely<DB>, key: string, rule: RateRule, nowMs = Date.now()): Promise<RateDecision> {
  const windowMs = rule.window * 1000
  try {
    // A window older than `window` restarts at 1; otherwise count one more.
    const row = await db
      .insertInto('rate_limits')
      .values({ key, count: 1, window_start: nowMs })
      .onConflict(oc => oc.column('key').doUpdateSet({
        count: sql<number>`CASE WHEN rate_limits.window_start <= ${nowMs - windowMs} THEN 1 ELSE rate_limits.count + 1 END`,
        window_start: sql<number>`CASE WHEN rate_limits.window_start <= ${nowMs - windowMs} THEN ${nowMs} ELSE rate_limits.window_start END`,
      }))
      .returning(['count', 'window_start'])
      .executeTakeFirst()
    // Now and then, drop rows nobody has touched for a day.
    if (Math.random() < 0.01) {
      await db.deleteFrom('rate_limits').where('window_start', '<', nowMs - DAY_MS).execute()
    }
    if (!row || row.count <= rule.max) return { allowed: true, retryAfter: null }
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((row.window_start + windowMs - nowMs) / 1000)) }
  } catch (err) {
    console.error('[rate-limit] failing open', key, (err as Error).message)
    return { allowed: true, retryAfter: null }
  }
}

/** Per-user limits for the app's own AI endpoints (each request is a paid Groq call). */
export const AI_RATE_RULES = {
  agent: { window: 60, max: 30 },
  voice: { window: 60, max: 20 },
  insights: { window: 60 * 60, max: 10 },
  receipt: { window: 60, max: 10 },
} satisfies Record<string, RateRule>

/**
 * Per-user limits for email/SMS ingest (each call is a Groq parse, and anyone
 * holding the token can call it). The forwarder sends at most 25 threads a run
 * and retries anything that isn't a 2xx on its next run, so a 429 loses nothing.
 */
export const INGEST_RATE_RULES = {
  minute: { window: 60, max: 30 },
  day: { window: 24 * 60 * 60, max: 500 },
} satisfies Record<string, RateRule>

/** Cloudflare's Workers rate-limiting binding (wrangler.toml [[ratelimits]]). */
export type RateLimitBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> }

/**
 * The per-IP check SMS/email ingest runs before its token lookup, so guessing
 * tokens can't make it read D1 without limit. Counted in memory by Cloudflare,
 * not in D1. Fails open, like consumeRateLimit: no binding (an instance deployed
 * before it existed), no IP, or a binding error lets the request through to the
 * token check and the per-user limits.
 */
export async function ingestIpAllowed(binding: RateLimitBinding | undefined, ip: string | null): Promise<boolean> {
  if (!binding || !ip) return true
  try {
    return (await binding.limit({ key: `ingest:${ip}` })).success
  } catch (err) {
    console.error('[rate-limit] ingest IP check failing open', (err as Error).message)
    return true
  }
}
