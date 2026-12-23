# v2.0.0 release audit (23 Dec 2026)

Audit of `main` at `b7aaa53` for sync, auth, offline use, accessibility and mobile UX, ranked by severity. **Verified** means a test was run that shows the problem (a throwaway test, or the test in the fix PR, which fails on `main`). **Read** means it comes from reading the code only. Steps to reproduce use the local demo (`pnpm dev:demo`) or the public demo's seeded data only.

## Gate results at b7aaa53

| Check | Result |
|---|---|
| `pnpm lint` | exit 0: 0 errors, 1 warning (`src/app/login/page.tsx:36`, `@next/next/no-location-assign-relative-destination`) |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 190 files passed, 1 skipped; **1,850 tests passed**, 1 skipped (the opt-in live router eval) |
| `pnpm build` | exit 0; `sw.js` 42,978 bytes, 11 precached files |
| `opennextjs-cloudflare build` | exit 0 |
| `pnpm audit --audit-level=moderate` | **exit 1**: 1 moderate, `semver` >=7.0.0 <7.8.6 via `@serwist/next` and `@serwist/turbopack` (the same failure as the 21 Dec scheduled run) |

## Ranked findings

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| 1 | Critical | Sync | Offline edits never reach other devices (HLC pull cursor) | Fix: #79 |
| 2 | High | Auth/demo | Demo receipt uploads spend the shared Groq key and fill demo R2 | Fix: #78 |
| 3 | High | Sync | Edits on a slow-clock device are dropped (`receiveHlc` never called) | Fix: #80 |
| 4 | High | Offline | Voice notes queued offline are thrown away on retry | Fix: #81 |
| 5 | High | Offline | The app is blank offline after a reload | Fix: #82 |
| 6 | High | A11y | Deletes rely on a 6-second Undo toast that keyboard and screen-reader users can't reach | Open |
| 7 | High | A11y/mobile | Focus scrolls behind the fixed dock and capture field below 1024 px | Open |
| 8 | High | A11y | The editor never gets focus on open, and focus is dropped on close | Open |
| 9 | High | A11y | Click-to-edit amount, title and due date fields have no accessible name | Open |
| 10 | Medium-High | Sync | A clock set days ahead once holds a device's ops back for days | Fix: #80 |
| 11 | Medium | Offline | Cold start offline fails more than 24 h after the last online visit | Open |
| 12 | Medium | Offline | Voice/receipt items in flight when the tab closed are never retried | Fix: #81 |
| 13 | Medium | Sync | The pull is unbounded; the client rewrites `synced_op_ids` every round | Pull paged in #79; `synced_op_ids` open |
| 14 | Medium | Auth | The PIN lock covers only `/app` and `/assistant` | Open |
| 15 | Medium | Auth | `POST /api/ingest/token` is exempt from the cross-site write check | Open |
| 16 | Medium | A11y | No visible focus ring on the green panel ("Show table" on /analytics) | Open |
| 17 | Medium | A11y | No focus indicator in forced-colors / high-contrast mode | Open |
| 18 | Medium | A11y | Completing a task is silent, with no Undo, and focus is lost | Open |
| 19 | Medium | A11y | All 24 routes share the page title "Lifeloom" | Open |
| 20 | Medium | Mobile | iOS zooms on focus for 14–15 px selects and inputs | Open |
| 21 | Medium | CI | Weekly security audit fails on `semver` <7.8.6 (moderate, build-time) | Open |
| 22 | Low-Medium | Demo | `PUT /api/user-prefs` in demo changes settings for every visitor | Open |
| 23 | Low-Medium | Sync | Bulk automatic edits from an out-of-date device undelete entries | Open |
| 24 | Low | Sync | Two edits at the same moment could share an HLC | Fix: #80 |
| 25 | Low | Auth | 1-year sessions, no "sign out other devices", passkey add fails after 24 h | Open |
| 26 | Low | Auth | `/api/ingest/sms` does its D1 token lookup before any rate limit | Open |
| 27 | Low | Push | `GET /api/push/pending` marks notifications read | Open |
| 28 | Low | Security | The enforced CSP allows `'unsafe-inline'` scripts | Open |
| 29 | Low | A11y | Smaller items: live regions mounted with their text, global "/" shortcut, hover-only day strip, `aria-label` on a span, reduced motion only on one keyframe | Open |

## Details

### 1. Critical: offline edits never reach other devices (Verified, fixed in #79)
- **Where:** `src/app/api/sync/route.ts`: `pull.where('hlc', '>', last_synced_hlc)`. `nextCursor` in `src/lib/sync-server.ts` caps the cursor at `now − 5 min`.
- **Why:** an op's HLC is its writer's clock at the time of the edit. When a device that was offline for more than 5 minutes uploads, its ops sort below every other device's cursor and are never sent to them.
- **Reproduce:**
  1. In two browser profiles on the local demo, put profile B offline and add a note.
  2. Wait more than 5 minutes, adding something in profile A.
  3. Bring B back online. A never shows B's note.
- **Test:** `tests/sync-integration.test.ts`, "sends another device an edit made offline long before its cursor".

### 2. High: demo receipt uploads (Verified, fixed in #78)
- **Where:** `src/app/api/receipt/route.ts` has no `isDemoMode` check.
- **Why:** every demo visitor is `demo-user`, so any visitor can make vision calls on the shared Groq key and store files in `pulse-demo-receipts`. The 4-hour reset doesn't wipe R2, and the per-user rate limit becomes one global bucket.
- **Reproduce:** on the local demo, `curl -F image=@any.jpg http://localhost:3000/api/receipt`.

### 3. High: slow-clock edits dropped (Verified, fixed in #80)
- **Where:** `receiveHlc` in `src/lib/hlc.ts` is never called. `generateOp` only ticks from `Date.now()`.
- **Why:** after pulling a change from a device with the right time, an edit made on a device whose clock is 2 minutes slow gets a lower HLC and loses.
- **Reproduce:** set one device's clock 3 minutes back, edit a task on the other device, let the first one sync, then edit the same task on the first device. The edit doesn't stick.

### 4. High: offline voice notes lost (Read, fixed in #81)
- **Where:** `src/app/app/page.tsx`, the voice drain's `processBlob` discards `callVoiceApiStreaming`'s result. `/api/voice` saves nothing itself.
- **Reproduce:**
  1. Go offline and record a voice expense. "Queued" shows.
  2. Go online. The item is marked done and no entry appears.

### 5. High: blank offline after a reload (Verified in node, fixed in #82)
- **Where:** 18 pages and background sync call `authClient.getSession()` with no fallback. Offline it rejects, so `user` stays null.
- **Reproduce:**
  1. Open /app online, then switch DevTools to Offline and reload.
  2. The lists are empty and captures do nothing.

### 6. High: delete relies on a 6-second Undo toast (Read)
- **Where:** delete in `money/money-list.tsx`, `tasks/task-list.tsx`, `notes/notes-list.tsx` and `learning/learning-list.tsx` runs at once. `providers/undo-provider.tsx` has `TOAST_MS = 6000`. The sonner timer pauses on hover, not on focus.
- **Why:** the toast is last in the tab order, and focus falls to `<body>` after the row unmounts.
- **Reproduce:** keyboard only, ⋯ → Delete on an entry, then try to Tab to Undo within 6 s.
- **Fix:** keep the toast until it is dismissed, and move focus to the next row.

### 7. High: focus hidden behind the dock (Read)
- **Where:** `layout/tab-bar.tsx` (fixed dock), `app/app/page.tsx` (fixed capture form below `lg`). There is no `scroll-padding`, and `DOCK_CLEARANCE` assumes a fixed form height.
- **Reproduce:** at 960 px wide, or 200% zoom, Tab through Money entries. The focused ⋯ buttons slide under the dock.
- **WCAG:** 2.4.11.

### 8. High: the editor doesn't take focus (Read)
- **Where:** `app/app/page.tsx`: `editTask`, `editLearning` and `editNote` only `setDraft`. The capture input is `disabled` while the chip is open, and `onCancel` doesn't restore focus.
- **Reproduce:** ⋯ → Edit. Focus stays on the row and nothing is announced. Cancel, and focus is lost.

### 9. High: unnamed edit fields (Read)
- **Where:** `capture/confirmation-chip.tsx`: the amount `<Input autoFocus inputMode="decimal" …>`, the task title and the due date `<Input>`s have no `aria-label`.
- **WCAG:** 4.1.2.

### 10. Medium-High: a clock that ran ahead once (Verified, fixed in #80)
- **Where:** `tickHlc` never goes backwards, and the server holds back ops more than a day ahead.
- **Why:** once a clock was set 3 days ahead, every later op is held for about 2 days.

### 11. Medium: offline cold start after 24 h (Verified against serwist's ExpirationPlugin)
- **Where:** `src/app/sw.ts` uses `defaultCache` (page rules `maxAgeSeconds: 86400`). There is no precached app shell or offline fallback. `cacheOnNavigation` and `reloadOnOnline` in `next.config.ts` do nothing under Turbopack.
- **Reproduce:** open /app, set the clock forward a day, go offline and reload. The browser shows its offline error.

### 12. Medium: interrupted queue items (Verified, fixed in #81)
- **Where:** `src/lib/voice-queue.ts` and `src/lib/receipt-queue.ts` only pick `queued`. An item left `transcribing` or `processing` stays there forever.

### 13. Medium: unbounded pull (Verified; the pull is paged in #79)
- **Where:**
  - `route.ts`: the pull has no `.limit`.
  - `sync-client.ts` re-reads the whole `op_log` and a comma-joined `synced_op_ids` string every round.
- **Status:** still open for `synced_op_ids`. Replace it with a flag or index on `op_log`.

### 14. Medium: PIN lock gaps (Read)
- **Where:** `<LockGate>` only wraps `app/app/page.tsx` and `assistant/page.tsx`.
- **Reproduce:** set a PIN, then type /settings/data. Export renders without the PIN.
- **Fix:** mount the gate once for all signed-in routes.

### 15. Medium: ingest token rotation exempt from the origin check (Verified)
- **Where:** `src/lib/request-origin.ts`: `EXEMPT_PREFIXES` includes all of `/api/ingest/`. `/api/ingest/token` is a cookie route that rotates the token.
- **Why:** a same-site page can break the bank-alert forwarder. This affects custom-domain self-hosts; `*.workers.dev` is protected.
- **Fix:** exempt only `/api/ingest/sms`.

### 16–20. Medium: accessibility and mobile (Read; contrast numbers computed)
- **16:** `charts/net-worth-line.tsx`: the "Show table" ring uses `--ring` `#10261F` on `--panel` `#10261F`, a 1.00:1 ratio. Use `ring-panel-highlight`, which is 7.72:1.
- **17:** `outline-none` (not `outline-hidden`) in `ui/*` and `shared/swipe-row.tsx`, and no `forced-colors` rule, so there is no focus indicator in high-contrast mode.
- **18:** `tasks/task-list.tsx`: completing a task never calls `undo.push`, and the row unmounts with focus on it.
- **19:** the only `metadata.title` is in `src/app/layout.tsx`.
- **20:**
  - `ui/native-select.tsx` uses `text-sm` (14 px), and the call sites in `confirmation-chip.tsx` and `money/budget-section.tsx` don't override it.
  - The Assistant input is `text-[15px]`.
  - `ui/input.tsx` drops to `md:text-sm` from 768 px.
  - iOS zooms on focus for all of these.
- **Contrast:** every token pair otherwise passes 4.5:1. For example, `--muted-foreground` on the ground is 5.89, `--warning` 5.07, `--income` 6.21, and `--panel-highlight` on the panel 7.72.

### 21. Medium: security audit failing (Verified)
- `pnpm audit` reports `semver` <7.8.6 (ReDoS, moderate) via `@serwist/next` and `@serwist/turbopack`. It is build-time only.
- **Fix:** an override `'semver@7': '^7.8.6'` in `pnpm-workspace.yaml`, as done for cross-spawn in #54.

### 22–29. Lower
- **22:** `src/app/api/user-prefs/route.ts` writes for `demo-user` in demo mode (Verified).
- **23:** `src/lib/op-log.ts` lets any update with a later HLC clear a tombstone. Category merge, dedupe and autotag from a device that hasn't pulled a delete bring the entry back (Verified).
- **24:** read-tick-write of `local_hlc` wasn't atomic (Verified, fixed in #80).
- **25:** `src/lib/auth.ts` sets no `session.freshAge`. Better Auth's default of 1 day makes passkey registration fail on old sessions, and there is no revoke-other-sessions UI (Read).
- **26:** `/api/ingest/sms` has no IP rate limit before its D1 lookup (Read).
- **27:** `/api/push/pending` marks notifications read inside a GET (Read).
- **28:** `next.config.ts`: `script-src 'self' 'unsafe-inline'`. No `dangerouslySetInnerHTML` was found (Read).
- **29:** `capture/voice-recorder.tsx`, `capture/receipt-button.tsx` and the offline line mount `role="status"` together with their text. The "/" shortcut is global. `money/day-strip.tsx` amounts are hover-only. `tasks/task-list.tsx` puts `aria-label` on a span. Reduced motion covers only `.pulse-flash`.

## Not tested

- Real multi-device sync against Cloudflare D1 and Workers.
- A real screen reader (VoiceOver, TalkBack, NVDA), a real phone, or Windows high-contrast mode.
- Service-worker behaviour in a browser (install, offline cold start, cache eviction across deploys).
- Whether the live demo Worker has `GROQ_API_KEY` set.
- Rendering at 320 px. No headless browser was available, and the repo's vitest runs without a DOM.
