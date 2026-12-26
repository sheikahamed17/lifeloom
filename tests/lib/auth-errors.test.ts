import { describe, it, expect } from 'vitest'
import { needsFreshSignIn } from '@/lib/auth-errors'

describe('needsFreshSignIn', () => {
  it('spots Better Auth\'s not-fresh refusal by its code', () => {
    expect(needsFreshSignIn({ code: 'SESSION_NOT_FRESH', status: 403 })).toBe(true)
  })
  it('spots it by status and message when the code is missing', () => {
    expect(needsFreshSignIn({ status: 403, message: 'Session is not fresh' })).toBe(true)
  })
  it('leaves every other failure alone', () => {
    expect(needsFreshSignIn(null)).toBe(false)
    expect(needsFreshSignIn({ status: 403, message: 'Forbidden' })).toBe(false)
    expect(needsFreshSignIn({ code: 'UNAUTHORIZED', status: 401 })).toBe(false)
  })
})
