import { compareHlc, parseHlc } from '@/lib/hlc'
import type { Op } from '@/types/ops'

/**
 * Dedup + order: the incoming ops the server does not already have (by id),
 * sorted by HLC. The order matters for materialization: a client's backlog can
 * carry a create and a later update/delete of the same row in one push, and
 * applying the update first fails a NOT NULL constraint on insert (the create
 * then lands as if the update never happened).
 */
export function filterNewOps(incomingOps: Op[], existingIds: Set<string>): Op[] {
  return incomingOps
    .filter(o => !existingIds.has(o.id))
    .sort((a, b) => compareHlc(parseHlc(a.hlc), parseHlc(b.hlc)))
}

/** The ops a client is missing: filter to hlc > cursor (if given), sorted by HLC. */
export function orderOpsAfter(ops: Op[], cursor?: string): Op[] {
  const filtered = cursor
    ? ops.filter(o => compareHlc(parseHlc(o.hlc), parseHlc(cursor)) > 0)
    : ops
  return [...filtered].sort((a, b) => compareHlc(parseHlc(a.hlc), parseHlc(b.hlc)))
}

// ── The clock window ─────────────────────────────────────────────────────────
// The pull cursor is an HLC, so one op stamped in the future moved every
// device's cursor ahead of ops written afterwards, which were then never sent
// (and an HLC past year 275760 crashed every device that applied it). A device
// whose clock runs ahead does the same with no attacker. So:
//  - an op more than a day ahead of the server is held back: neither stored nor
//    acknowledged, so its device re-sends it and it goes through once real time
//    is within a day of it (nothing is lost);
//  - the cursor handed back never passes the server's clock less a few minutes,
//    so an op from a device whose clock runs a little behind still reaches the
//    others (the overlap is re-sent and skipped by op id);
//  - a stored cursor from before this, ahead of the window, is ignored, and that
//    device pulls everything once.

export const MAX_CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000
export const CURSOR_LAG_MS = 5 * 60 * 1000

const pad16 = (ms: number) => Math.max(0, Math.floor(ms)).toString().padStart(16, '0')

/** The physical milliseconds of a serialized HLC. */
export function hlcMs(hlc: string): number {
  return Number.parseInt(hlc.slice(0, 16), 10)
}

/** True when `hlc` is further ahead of `nowMs` than any device's clock may be. */
export function isTooFarAhead(hlc: string, nowMs: number): boolean {
  return hlcMs(hlc) > nowMs + MAX_CLOCK_AHEAD_MS
}

/** Every HLC the server stores or sends sorts below this (string order). */
export function pullCeiling(nowMs: number): string {
  return pad16(nowMs + MAX_CLOCK_AHEAD_MS + 1)
}

/** The latest cursor the server hands out at `nowMs`. */
export function cursorCap(nowMs: number): string {
  return `${pad16(nowMs - CURSOR_LAG_MS)}-000000-server`
}

/** The cursor for a response: its newest op (or the client's cursor), never past the cap. */
export function nextCursor(newestSent: string | undefined, clientCursor: string | undefined, nowMs: number): string {
  const candidate = newestSent ?? clientCursor ?? '0000000000000000-000000-server'
  const cap = cursorCap(nowMs)
  return candidate > cap ? cap : candidate
}
