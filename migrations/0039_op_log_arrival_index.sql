-- Sync pulls by arrival: ops a device hasn't been sent, in the order the server
-- stored them (applied_at, then id), instead of by HLC. An op's HLC is its
-- writer's clock at the time of the edit, so ops uploaded by a device that had
-- been offline sorted before the other devices' cursors and were never pulled.
-- See src/lib/sync-server.ts. Index only: no row or column changes.
CREATE INDEX IF NOT EXISTS idx_op_log_user_applied ON op_log(user_id, applied_at, id);
