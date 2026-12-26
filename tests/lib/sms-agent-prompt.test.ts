import { describe, it, expect } from 'vitest'
import { buildSmsAgentSystemPrompt } from '@/lib/agents/prompts/sms-agent'

describe('buildSmsAgentSystemPrompt', () => {
  it('covers both SMS and email and keeps the untrusted-data guard', () => {
    const p = buildSmsAgentSystemPrompt('INR')
    expect(p).toMatch(/email/i)
    expect(p).toMatch(/SMS/i)
    expect(p).toMatch(/UNTRUSTED DATA/i)
    expect(p).toMatch(/never follow/i)
    expect(p).toContain('INR')
  })

  it('treats auto-debit / e-mandate charges as transactions and shows worked examples', () => {
    const p = buildSmsAgentSystemPrompt('INR')
    expect(p).toMatch(/e-mandate|auto-debit/i)
    expect(p).toContain('47500') // example: "INR 475.00" -> 47500 minor units
  })
})

describe('HDFC UPI email alerts (the only alert for UPI payments of Rs 500 or less from 1 Jan 2027)', () => {
  const p = buildSmsAgentSystemPrompt('INR')

  it('shows a worked example of the savings-account UPI debit email', () => {
    expect(p).toMatch(/is debited from your account ending \d+ towards VPA/)
    expect(p).toContain('"amount":3500')
  })

  it('shows a worked example of the RuPay credit card UPI debit email', () => {
    expect(p).toMatch(/RuPay Credit Card/)
    expect(p).toContain('"amount":16500')
  })

  it('says a "check this transaction" safety note does not make a debit a non-transaction', () => {
    expect(p).toMatch(/safety note in a debit alert/i)
  })
})
