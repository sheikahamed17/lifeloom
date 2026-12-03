-- A money entry can say which card it paid (a card bill paid from a bank, often
-- through a UPI app). Such an entry isn't spending, and it lowers what the card
-- owes; both are worked out when read (src/lib/shares.ts). Null = not a payment.
-- Applied by `wrangler d1 migrations apply` (the deploy workflow); don't also run it by hand.
ALTER TABLE money_entries ADD COLUMN pays_account_id TEXT;
