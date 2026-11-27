import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { R2Bucket } from '@cloudflare/workers-types'
import { getSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  { params }: { params: Promise<{ key: string[] }> },
) {
  const session = await getSession(req)
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  // Next 16: dynamic route params are async — they MUST be awaited before access.
  // (Accessing params.key synchronously yields undefined on Next 16.)
  const { key: keyParts } = await params
  const key = keyParts.join('/')
  const userId = session.user.id

  // Verify the key starts with the user's ID (path prefix check)
  if (!key.startsWith(userId + '/')) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const { env } = getCloudflareContext()
  const r2 = (env as { RECEIPTS: R2Bucket }).RECEIPTS
  if (!r2) return NextResponse.json({ error: 'r2_not_configured' }, { status: 500 })

  // R2 keys are at most 1024 bytes; a longer one can't exist (R2 throws on it).
  if (new TextEncoder().encode(key).length > 1024) return NextResponse.json({ error: 'not found' }, { status: 404 })
  let obj: Awaited<ReturnType<R2Bucket['get']>>
  try {
    obj = await r2.get(key)
  } catch (err) {
    console.error('[receipt] R2 get failed', (err as Error)?.message)
    return NextResponse.json({ error: 'storage_unavailable' }, { status: 502 })
  }
  if (!obj) return NextResponse.json({ error: 'not found' }, { status: 404 })

  // R2's obj.body is a ReadableStream<Uint8Array> — a valid BodyInit at runtime; the cast is only to satisfy TS narrowing.
  return new Response(obj.body as BodyInit, {
    status: 200,
    headers: {
      'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      // no-store: a receipt must not outlive the session in the browser's caches.
      'cache-control': 'private, no-store',
    },
  })
}
