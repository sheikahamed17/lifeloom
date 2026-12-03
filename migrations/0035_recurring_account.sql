-- A recurring money rule can name the account its entries are on (e.g. an EMI
-- debited from a bank account), so each entry it creates moves that balance.
-- Null = no account, as before. Transfer rules keep using from/to_account_id.
-- Applied by `wrangler d1 migrations apply` (the deploy workflow). Don't also run it by hand:
-- a manual ALTER isn't recorded in d1_migrations, and the workflow would then fail on a duplicate column.
ALTER TABLE recurring_rules ADD COLUMN account_id TEXT;
