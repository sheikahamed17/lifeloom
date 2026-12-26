/**
 * Bank alert fixtures for the SMS/email agent (src/lib/agents/sms-agent.ts).
 *
 * From 1 Jan 2027 HDFC Bank stops texting UPI payments of Rs 500 or less and
 * sends only an email, so these two email layouts become the only record of
 * small UPI spends. The bodies follow the plain-text shape the Apps Script
 * forwards (GmailMessage.getPlainBody()); account and card digits, VPAs and
 * reference numbers are made up.
 *
 * Used by tests/agents/sms-agent.test.ts (mocked model) and by
 * `AGENT=sms pnpm exec tsx scripts/eval-agents.ts` (real Groq).
 */
import type { SmsAgentResponse } from '@/lib/agents/schemas/sms-agent-response'

export type SmsCase = { id: string; text: string; expect: SmsAgentResponse }

/** HDFC savings account UPI debit email ("You have done a UPI txn. Check details!"). */
export const HDFC_UPI_ACCOUNT_EMAIL = [
  ' HDFC BANK',
  '',
  '| |',
  '| |',
  '',
  "| Dear Customer, Greetings from HDFC Bank! Rs.35.00 is debited from your account ending 1234 towards VPA *********0000@okaxis (EXAMPLE TEA STALL) on 26-12-26. UPI transaction reference no.: 600000000001. If you did not authorize this transaction, please report it immediately. We're here to support you in every step of the way. Warm regards, HDFC Bank |",
  '| |',
  '| For more details on Service charges and Fees, [* click here.*](https://example.com/fees) |',
  '| © HDFC Bank |',
].join('\n')

/** HDFC RuPay credit card UPI debit email (same subject, table-heavy body). */
export const HDFC_UPI_RUPAY_EMAIL = [
  ' HDFC BANK',
  '',
  '| |',
  '| |',
  '',
  '| Dear *Customer*, Greetings from *HDFC Bank!* We\'re sharing this alert to help you quickly check a recent *UPI transaction* made using your *RuPay Credit Card.* *Transaction Details: Rs.165.00* has been *debited* from your *RuPay Credit Card (ending 9999)* Paid to *************0000@okbizaxis* Date: *25-12-26 UPI Transaction Reference Number: 600000000002 Important Note:* If *you made this transaction,* no action is needed. If *you did not make this transaction,* please act *immediately.* Warm Regards, *HDFC Bank* |',
  '| |',
  '| © HDFC Bank |',
].join('\n')

export const SMS_CASES: SmsCase[] = [
  {
    id: 'hdfc-upi-account-email-small',
    text: HDFC_UPI_ACCOUNT_EMAIL,
    expect: { is_transaction: true, amount: 3500, currency: 'INR', direction: 'out' },
  },
  {
    id: 'hdfc-upi-rupay-email-small',
    text: HDFC_UPI_RUPAY_EMAIL,
    expect: { is_transaction: true, amount: 16500, currency: 'INR', direction: 'out' },
  },
]
