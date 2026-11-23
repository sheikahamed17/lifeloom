import { z } from 'zod'

/**
 * The app's single zod import. Import `z` from '@/lib/z', never from 'zod'
 * (ESLint enforces it).
 *
 * `jitless`: zod 4 compiles a fast parser for each object schema with
 * `new Function`, and first probes whether that's allowed. Under the app's
 * Content-Security-Policy (no 'unsafe-eval') the probe is a CSP violation even
 * though zod catches it, so the CSP could not be enforced. Jitless parsing is
 * the same result, a little slower, and never evaluates strings as code.
 *
 * zod decides when a schema is CONSTRUCTED (at module load), so this must run
 * before any schema exists; importing `z` from here guarantees that, because a
 * module's imports are evaluated before the module itself.
 */
z.config({ jitless: true })

export { z }
