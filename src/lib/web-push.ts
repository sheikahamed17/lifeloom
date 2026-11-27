import { importJWK, SignJWT, type JWK } from 'jose'
import type { Kysely } from 'kysely'
import type { DB } from '@/lib/db'
import type { VapidEnv } from '@/lib/vapid-env'

export type { VapidEnv } from '@/lib/vapid-env'

/**
 * The VAPID `sub` claim: how a push service can reach whoever runs this
 * instance. Each instance's own: VAPID_SUBJECT, else the instance URL. (It was
 * the maintainer's personal address, sent by every self-hosted copy.)
 */
export function vapidSubject(env: VapidEnv): string {
  const explicit = env.VAPID_SUBJECT?.trim()
  if (explicit && /^(mailto:|https:\/\/)/.test(explicit)) return explicit
  try {
    if (env.BETTER_AUTH_URL) return new URL(env.BETTER_AUTH_URL).origin
  } catch { /* not a URL: fall through */ }
  return 'mailto:lifeloom@localhost'
}

/**
 * Where the server may POST a push: an https URL on a public host name. The
 * endpoint comes from the browser, so anything else (http, file:, an IP
 * address, localhost) is refused at subscribe time and again before sending.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL
  try { url = new URL(endpoint) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return false   // IPv4 / IPv6 literals
  return host.includes('.')
}

/**
 * Build a VAPID Authorization header for Web Push
 * Uses ES256 (ECDSA P-256) JWT with subject, audience, and expiration claims.
 */
export async function buildVapidAuthHeader(endpoint: string, env: VapidEnv): Promise<string> {
  const privateKeyJson = env.VAPID_PRIVATE_KEY
  const publicKey = env.VAPID_PUBLIC_KEY

  if (!privateKeyJson || !publicKey) {
    throw new Error('VAPID_PRIVATE_KEY and VAPID_PUBLIC_KEY are required')
  }

  try {
    const privateKeyObj = JSON.parse(privateKeyJson) as JWK
    const privateKey = await importJWK(privateKeyObj, 'ES256')

    const url = new URL(endpoint)
    const now = Math.floor(Date.now() / 1000)
    const exp = now + 12 * 3600 // 12-hour expiration

    const jwt = await new SignJWT({})
      .setSubject(vapidSubject(env))
      .setAudience(url.origin)
      .setExpirationTime(exp)
      .setProtectedHeader({ alg: 'ES256' })
      .sign(privateKey)

    return `vapid t=${jwt}, k=${publicKey}`
  } catch (err) {
    throw new Error(`Failed to build VAPID header: ${(err as Error).message}`)
  }
}

/**
 * Send a wake-up push notification to a single subscription endpoint.
 * Returns 'ok' on success, 'gone' if the endpoint is permanently invalid (404/410),
 * or 'failed' on other errors.
 */
export async function sendWakeUpPush(
  sub: { endpoint: string },
  env: VapidEnv,
): Promise<'ok' | 'gone' | 'failed'> {
  // Subscriptions stored before endpoints were checked: never POST to those.
  if (!isAllowedPushEndpoint(sub.endpoint)) return 'gone'
  try {
    const header = await buildVapidAuthHeader(sub.endpoint, env)

    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        authorization: header,
        ttl: '86400',
      },
      body: '', // Empty body — pull-on-push pattern
    })

    if (res.ok) return 'ok'
    if (res.status === 404 || res.status === 410) return 'gone'
    return 'failed'
  } catch {
    return 'failed'
  }
}

/**
 * Send push notifications to all active subscriptions for a user.
 * Deletes subscriptions that return 'gone' (404/410).
 * Increments failed_count and deletes after 5 consecutive failures.
 * Resets failed_count to 0 on success.
 */
export async function sendPushToUser(
  db: Kysely<DB>,
  env: VapidEnv,
  userId: string,
): Promise<{ sent: number; pruned: number }> {
  const subs = await db
    .selectFrom('push_subscriptions')
    .where('user_id', '=', userId)
    .selectAll()
    .execute()

  let sent = 0
  let pruned = 0

  for (const sub of subs) {
    const result = await sendWakeUpPush({ endpoint: sub.endpoint }, env)

    if (result === 'gone') {
      // Endpoint is no longer valid; delete it
      await db
        .deleteFrom('push_subscriptions')
        .where('id', '=', sub.id)
        .execute()
      pruned++
    } else if (result === 'failed') {
      // Increment failed count; delete if >= 5
      const nextCount = sub.failed_count + 1
      if (nextCount >= 5) {
        await db
          .deleteFrom('push_subscriptions')
          .where('id', '=', sub.id)
          .execute()
        pruned++
      } else {
        await db
          .updateTable('push_subscriptions')
          .set({ failed_count: nextCount })
          .where('id', '=', sub.id)
          .execute()
      }
    } else {
      // Success: reset failed_count to 0
      await db
        .updateTable('push_subscriptions')
        .set({ failed_count: 0 })
        .where('id', '=', sub.id)
        .execute()
      sent++
    }
  }

  return { sent, pruned }
}
