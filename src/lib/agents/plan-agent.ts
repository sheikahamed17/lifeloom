import type Groq from 'groq-sdk'
import { callGroqJSON, withRetry } from './llm-client'
import { buildPlanAgentSystemPrompt } from './prompts/plan-agent'
import { AssistantPlanSchema, type AssistantPlan } from '@/lib/assistant-plan'

type Args = {
  client: Groq
  text: string
  categories: Array<{ name: string; kind: 'spend' | 'income' }>
  accounts: string[]
  people?: string[]
  history?: string[]
  nowIso?: string
  userTz?: string
}

/** One sentence → an assistant plan (validated; throws on a plan the app can't run). */
export async function parseAssistantPlan({ client, text, categories, accounts, people, history, nowIso, userTz }: Args): Promise<AssistantPlan> {
  const system = buildPlanAgentSystemPrompt({
    nowIso: nowIso ?? new Date().toISOString(),
    userTz: userTz ?? 'UTC',
    categories,
    accounts,
    people,
  })
  const user = history && history.length > 0
    ? `Recent messages:\n${history.map(m => `- ${m}`).join('\n')}\n\nCurrent message: ${text}`
    : text

  const raw = await withRetry(
    () => callGroqJSON<unknown>({ client, model: 'openai/gpt-oss-120b', system, user, temperature: 0, maxTokens: 1200 }),
    { attempts: 3, baseMs: 500 },
  )
  const parsed = AssistantPlanSchema.safeParse(raw)
  if (!parsed.success) throw new Error(`assistant_plan: invalid plan — ${parsed.error.message}\nRaw: ${JSON.stringify(raw)}`)
  return parsed.data
}
