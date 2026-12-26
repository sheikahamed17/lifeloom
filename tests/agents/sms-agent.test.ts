import { describe, it, expect, vi, beforeEach } from 'vitest'
import type Groq from 'groq-sdk'
import { parseSms } from '@/lib/agents/sms-agent'
import { buildSmsAgentSystemPrompt } from '@/lib/agents/prompts/sms-agent'
import { SMS_CASES } from '../fixtures/sms-agent-cases'

const create = vi.fn()
const client = { chat: { completions: { create } } } as unknown as Groq

function reply(json: unknown) {
  return { choices: [{ message: { content: JSON.stringify(json) } }] }
}

describe('parseSms on HDFC UPI email alerts', () => {
  beforeEach(() => { create.mockReset() })

  for (const c of SMS_CASES) {
    it(`${c.id}: sends the whole email to the model and returns the parsed transaction`, async () => {
      create.mockResolvedValueOnce(reply(c.expect))
      const out = await parseSms({ client, text: c.text, defaultCurrency: 'INR' })
      expect(out).toEqual(c.expect)

      const args = create.mock.calls[0][0] as { messages: { role: string; content: string }[] }
      expect(args.messages[0]).toEqual({ role: 'system', content: buildSmsAgentSystemPrompt('INR') })
      expect(args.messages[1]).toEqual({ role: 'user', content: c.text })
    })
  }

  it('rejects a model answer with a fractional amount instead of storing it', async () => {
    create.mockResolvedValue(reply({ is_transaction: true, amount: 35.5, currency: 'INR', direction: 'out' }))
    await expect(parseSms({ client, text: SMS_CASES[0].text, defaultCurrency: 'INR' })).rejects.toThrow(/invalid response/)
  })
})
