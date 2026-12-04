import { z } from '@/lib/z'
import { SUPPORTED_CURRENCIES } from './money'

export const RecurringPayloadObject = z.object({
  amount: z.number().int().nonnegative(),
  currency: z.enum(SUPPORTED_CURRENCIES),
  direction: z.enum(['out', 'in']),
  category_id: z.string().min(1).nullable().optional(),
  description: z.string().max(120).nullable().optional(),
  period: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval_count: z.number().int().positive(),
  anchor_at: z.string().datetime(),
  next_due_at: z.string().datetime(),
  end_condition_kind: z.enum(['never', 'until', 'count']),
  end_until: z.string().datetime().nullable().optional(),
  end_count: z.number().int().positive().nullable().optional(),
  occurrences_so_far: z.number().int().nonnegative().optional(),
  is_active: z.union([z.literal(0), z.literal(1)]),
  // When both are set, the recur cron materializes a TRANSFER (not a money entry).
  // A transfer rule passes a placeholder direction ('out'), which the cron ignores.
  from_account_id: z.string().min(1).nullable().optional(),
  to_account_id: z.string().min(1).nullable().optional(),
  // A money rule's entries are on this account (moving its balance); ignored by transfer rules.
  account_id: z.string().min(1).nullable().optional(),
  // ...and each entry pays down this loan (still spending; lowers what is left on it).
  repays_loan_id: z.string().min(1).nullable().optional(),
  // An instalment plan: what it holds on its card's limit until its last payment.
  limit_hold: z.number().int().nonnegative().nullable().optional(),
})

export const RecurringPayloadSchema = RecurringPayloadObject.refine(
  (v) => v.end_condition_kind !== 'until' || !!v.end_until,
  { message: 'end_until is required when end_condition_kind = "until"' },
).refine(
  (v) => v.end_condition_kind !== 'count' || !!v.end_count,
  { message: 'end_count is required when end_condition_kind = "count"' },
)

export type RecurringPayload = z.infer<typeof RecurringPayloadSchema>
