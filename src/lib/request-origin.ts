// Cross-site write check for the app's own API (run in src/middleware.ts).
//
// The app's API routes are cookie-authenticated and read bodies with
// req.json(), which ignores the content type, so a form or a text/plain fetch
// from another site would be accepted. Browsers only hold that back today
// through the session cookie's SameSite=Lax, which doesn't help against a
// sibling subdomain of a self-hoster's domain (same site, different origin).
// So a write is refused when the browser says it came from anywhere but this
// origin. Requests with neither header (server-to-server: the cron worker, the
// email forwarder) aren't browser requests and pass; they carry their own secrets.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

// Better Auth checks origins itself; SMS/email ingest and cron are machine callers
// with bearer secrets. Only the ingest endpoint itself is exempt: /api/ingest/token
// rotates that secret with the owner's session cookie, so it gets the check.
const EXEMPT_PREFIXES = ['/api/auth/', '/api/ingest/sms', '/api/cron/']

export function isCrossSiteWrite(req: {
  method: string
  pathname: string
  host: string | null
  origin: string | null
  secFetchSite: string | null
}): boolean {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return false
  if (!req.pathname.startsWith('/api/')) return false
  if (EXEMPT_PREFIXES.some(p => req.pathname.startsWith(p))) return false

  // Sec-Fetch-Site is computed by the browser itself, so it's trusted first: a
  // proxy that rewrites Host can't then lock the owner out. Origin vs Host is
  // the fallback for browsers that don't send it.
  const site = req.secFetchSite?.toLowerCase()
  if (site) return site !== 'same-origin' && site !== 'none'
  if (req.origin) {
    if (req.origin === 'null') return true
    try {
      return new URL(req.origin).host.toLowerCase() !== (req.host ?? '').toLowerCase()
    } catch {
      return true
    }
  }
  return false
}
