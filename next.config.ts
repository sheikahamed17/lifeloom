import withSerwistInit from '@serwist/next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'
import { API_CSP } from './src/lib/csp'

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

// Security headers on every response (security audit, 23 Nov 2026). Pages get
// their Content-Security-Policy from the middleware instead: a fresh nonce per
// request, with no 'unsafe-inline' scripts (src/lib/csp.ts). The API gets a
// policy that lets nothing run. Static files get theirs from public/_headers.
const SECURITY_HEADERS = [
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
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/api/:path*', headers: [{ key: 'Content-Security-Policy', value: API_CSP }] },
    ]
  },
  turbopack: {},
  webpack(config) {
    return config
  },
})
