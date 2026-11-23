import withSerwistInit from '@serwist/next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

// `next dev` has no Cloudflare runtime, but the middleware and API routes call
// getCloudflareContext(). OpenNext's dev init gives them local D1/R2 bindings
// (miniflare, state under .wrangler/ which is git-ignored). Dev only: builds and
// the deployed Worker are untouched. `npm run dev:demo` points these two env vars
// at the demo config and a seeded local database; plain `npm run dev` uses wrangler.toml.
if (process.env.NODE_ENV === 'development') {
  void initOpenNextCloudflareForDev({
    configPath: process.env.LIFELOOM_WRANGLER_CONFIG ?? 'wrangler.toml',
    ...(process.env.LIFELOOM_LOCAL_STATE ? { persist: { path: process.env.LIFELOOM_LOCAL_STATE } } : {}),
  })
}

const withSerwist = withSerwistInit({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  // Dev has no service worker (Serwist doesn't support Turbopack and would rewrite
  // public/sw.js on every compile). The production build still generates it.
  disable: process.env.NODE_ENV !== 'production',
  cacheOnNavigation: true,
  reloadOnOnline: true,
})

// Security headers on every response (security audit, 23 Nov 2026).
// The Content-Security-Policy is ENFORCED in production builds (24 Nov 2026):
// zod runs jitless (src/lib/z.ts), so nothing in the app evaluates strings as
// code and 'unsafe-eval' is not needed. Next.js inlines its bootstrap scripts
// and styles, hence 'unsafe-inline'. `next dev` keeps only the framing/plugin
// directives enforced and the rest report-only, because hot reload uses eval.
const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')
const DEV_ENFORCED_CSP = ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"].join('; ')
const CSP_HEADERS = process.env.NODE_ENV === 'production'
  ? [{ key: 'Content-Security-Policy', value: CSP_DIRECTIVES }]
  : [
    { key: 'Content-Security-Policy', value: DEV_ENFORCED_CSP },
    { key: 'Content-Security-Policy-Report-Only', value: CSP_DIRECTIVES },
  ]
const SECURITY_HEADERS = [
  ...CSP_HEADERS,
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // No includeSubDomains: a self-hoster on their own domain shouldn't have every
  // subdomain forced onto HTTPS for a year by this app.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'Permissions-Policy', value: 'microphone=(self), camera=(self), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

export default withSerwist({
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }]
  },
  turbopack: {},
  webpack(config) {
    return config
  },
})
