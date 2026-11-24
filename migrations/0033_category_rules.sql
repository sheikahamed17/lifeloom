-- "Always file INDBAZAAR under Groceries": the merchants a category files new
-- email/SMS alerts under automatically, as a JSON array of the names the alerts
-- use (["INDBAZAAR"]). Set when the owner turns the rule on in Needs you; read
-- by /api/ingest/sms when an alert arrives (src/lib/category-rules.ts).
-- Nullable: most categories have none.
-- Apply to remote: wrangler d1 migrations apply DB --remote (idempotent).
ALTER TABLE categories ADD COLUMN match_merchants TEXT;
