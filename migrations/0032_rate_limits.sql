-- Rate-limit counters in D1 (security audit, 23 Nov 2026). Better Auth's
-- default store is memory, which on Workers is per isolate, so each isolate
-- counted on its own; a D1 row is shared by all of them. One fixed-window row
-- per key: `key` is e.g. "<ip>|/sign-in/magic-link" (Better Auth) or
-- "ai:<userId>" (the app's AI endpoints); `count` requests since
-- `window_start` (ms). Old rows are pruned as the table is used.
-- Apply to remote: wrangler d1 migrations apply DB --remote (idempotent).
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
