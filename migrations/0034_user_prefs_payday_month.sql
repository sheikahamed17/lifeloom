-- Opt-in "month starts on payday": money months run from the last working day of
-- the month before (or an earlier logged salary) instead of the 1st. Server-only,
-- like the rest of user_prefs; 0 = calendar months.
-- Apply to remote: wrangler d1 execute pulse --remote --command "ALTER TABLE user_prefs ADD COLUMN payday_month INTEGER NOT NULL DEFAULT 0"
ALTER TABLE user_prefs ADD COLUMN payday_month INTEGER NOT NULL DEFAULT 0;
