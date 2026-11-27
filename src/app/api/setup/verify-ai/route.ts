import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { makeGroqClient } from '@/lib/agents/llm-client'
import { checkAi } from '@/lib/setup'
import type { D1Database } from '@cloudflare/workers-types'
import { createDb } from '@/lib/db'
import { getSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// Step 3 of the wizard: prove the deploy-time GROQ_API_KEY actually works, so a
// new self-hoster never finishes setup believing AI capture/voice/query work
// when the key is missing or invalid. Uses a models-list call (no completion
// tokens). Always responds 200; the body carries the pass/fail + real error.
export async function POST(req: Request) {
  const { env } = getCloudflareContext()
  // Open only while no account exists (the wizard runs before sign-in); after
  // that, only the signed-in owner can make the server call Groq with its key.
  const session = await getSession(req)
  if (!session?.user) {
    // Fails closed: if the owner lookup errors, nobody unsigned gets through.
    const owner = await createDb((env as { DB: D1Database }).DB).selectFrom('user').select('id').limit(1).executeTakeFirst()
      .then(row => (row ? 'exists' : 'none'), () => 'unknown' as const)
    if (owner === 'unknown') return NextResponse.json({ error: 'unavailable' }, { status: 503 })
    if (owner === 'exists') return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const apiKey = (env as { GROQ_API_KEY?: string }).GROQ_API_KEY
  const result = await checkAi(apiKey ? () => makeGroqClient(apiKey).models.list() : null)
  return NextResponse.json(result)
}
