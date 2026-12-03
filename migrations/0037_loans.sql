-- Loans and card instalment plans.
-- accounts.liability_kind: 'loan' marks a liability as a loan (null or 'card' = a card).
-- money_entries.repays_loan_id: an EMI that pays down that loan. Unlike a card bill
-- payment it is still spending; it also lowers what is left on the loan.
-- recurring_rules.repays_loan_id: copied onto each entry the rule makes.
-- Applied by `wrangler d1 migrations apply` (the deploy workflow); don't also run it by hand.
ALTER TABLE accounts ADD COLUMN liability_kind TEXT;
ALTER TABLE money_entries ADD COLUMN repays_loan_id TEXT;
ALTER TABLE recurring_rules ADD COLUMN repays_loan_id TEXT;
