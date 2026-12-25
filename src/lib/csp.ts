// The Content-Security-Policy for pages (src/middleware.ts).
//
// Scripts run only if they carry this request's nonce: Next.js reads the nonce
// from the CSP request header and adds it to its own bootstrap and chunk
// scripts, so an injected <script> or inline handler is refused. That needs every
// page rendered per request (src/app/layout.tsx awaits connection()). Styles
// keep 'unsafe-inline': React's style attributes and the toast stylesheet can't
// carry a nonce, and inline styles can't run code.
// zod runs jitless (src/lib/z.ts), so 'unsafe-eval' isn't needed in production.

/** A fresh nonce per request: 16 random bytes, base64. */
export function makeNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
}

/** The page policy for one request. `dev` adds 'unsafe-eval' for hot reload. */
export function pageCsp(nonce: string, dev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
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
}

/** For responses that aren't pages (the API): nothing on them may run or be framed. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

/** Whether the middleware should give `pathname` a page policy: not the API, not a static file. */
export function needsPageCsp(pathname: string): boolean {
  return !pathname.startsWith('/api/') && !/\.[a-zA-Z0-9]+$/.test(pathname)
}
