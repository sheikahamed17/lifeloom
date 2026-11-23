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
// - Enforced: nothing that can break the app. No framing (clickjacking), no
//   plugins, no <base> hijack, no MIME sniffing, a strict referrer, HTTPS only,
//   and device features limited to what the app uses (microphone for voice,
//   camera for receipt photos).
// - Report-only: the full script/style/connect policy. Browsers log what it
//   WOULD block without blocking anything; enforce it once the console is clean.
//   Next.js inlines bootstrap scripts and styles, hence 'unsafe-inline' for now.
const ENFORCED_CSP = ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"].join('; ')
const REPORT_ONLY_CSP = [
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
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: ENFORCED_CSP },
  { key: 'Content-Security-Policy-Report-Only', value: REPORT_ONLY_CSP },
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
