import { NextResponse, type NextRequest } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { middlewareRedirect } from '@/lib/setup'
import { isDemoMode } from '@/lib/demo'
import { isCrossSiteWrite } from '@/lib/request-origin'

// First-run gate: until an owner account exists in D1, force every route to the
// /setup wizard so a new self-hoster's first action is creating their account.
// The zero-user → has-user transition is one-way, so once we've seen an owner
// we cache it for this isolate and stop querying D1 on every request.
let ownerExists = false

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // A write to the app's API from another site or origin (src/lib/request-origin.ts).
  if (isCrossSiteWrite({
    method: req.method,
    pathname,
    host: req.headers.get('host'),
    origin: req.headers.get('origin'),
    secFetchSite: req.headers.get('sec-fetch-site'),
  })) {
    return NextResponse.json({ error: 'cross_site_request' }, { status: 403 })
  }

  // Static assets (anything with a file extension: .js/.png/.svg/.webmanifest…)
  // never gate — the wizard needs its own assets while no user exists.
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) return NextResponse.next()

  // The public demo skips the first-run setup wizard entirely — every visitor
  // is auto-signed-in as the shared demo user (src/lib/demo.ts).
  if (isDemoMode(getCloudflareContext().env as { DEMO_MODE?: string })) return NextResponse.next()

  let usersExist = ownerExists
  if (!usersExist) {
    const db = (getCloudflareContext().env as { DB?: D1Database }).DB
    // Fail open — a missing binding, a transient D1 error, or a pre-migration
    // state must never 500 every route and lock the whole instance out. On any
    // failure we let the request through (the client auth/login flow still
    // works); the gate simply doesn't force /setup this time.
    if (!db) return NextResponse.next()
    try {
      const row = await db.prepare('SELECT 1 FROM user LIMIT 1').first()
      usersExist = Boolean(row)
      if (usersExist) ownerExists = true
    } catch {
      return NextResponse.next()
    }
  }

  const target = middlewareRedirect({ usersExist, pathname })
  if (target && target !== pathname) {
    const url = req.nextUrl.clone()
    url.pathname = target
    url.search = ''
    return NextResponse.redirect(url)
  }
  return NextResponse.next()
}

export const config = {
  // Run on everything except Next internals; the setup allowlist (/setup,
  // /api/setup, /api/auth, /api/health) is enforced inside middlewareRedirect,
  // and static assets are skipped by the extension check above.
  matcher: ['/((?!_next/|favicon.ico).*)'],
}
