import { z } from '@/lib/z'
import { SUPPORTED_CURRENCIES } from './money'

export const AccountPayloadSchema = z.object({
  name: z.string().min(1).max(40),
  type: z.enum(['asset', 'liability']),
  opening_balance: z.number().int(),   // minor units, may be negative, in `currency`
  currency: z.enum(SUPPORTED_CURRENCIES),
  icon: z.string().max(8).nullable().optional(),
  is_archived: z.literal(0).or(z.literal(1)).optional(),
  match_hints: z.string().max(200).nullable().optional(),
  is_default: z.literal(0).or(z.literal(1)).optional(),   // never null: NOT NULL DEFAULT 0 column
  liability_kind: z.enum(['card', 'loan']).nullable().optional(),   // a liability is a card unless 'loan'
  credit_limit: z.number().int().nonnegative().nullable().optional(),   // minor units
  limit_shared_with: z.string().min(1).nullable().optional(),         // the card whose limit this one shares
})

export type AccountPayload = z.infer<typeof AccountPayloadSchema>
