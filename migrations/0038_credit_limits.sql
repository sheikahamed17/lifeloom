-- Credit limits.
-- accounts.credit_limit: a card's limit (minor units), or null.
-- accounts.limit_shared_with: the card whose limit this card shares (two cards from one bank often do).
-- recurring_rules.limit_hold: what an instalment plan holds on its card's limit until its last payment.
-- Applied by `wrangler d1 migrations apply` (the deploy workflow); don't also run it by hand.
ALTER TABLE accounts ADD COLUMN credit_limit INTEGER;
ALTER TABLE accounts ADD COLUMN limit_shared_with TEXT;
ALTER TABLE recurring_rules ADD COLUMN limit_hold INTEGER;
