# Changelog

All notable changes to Lifeloom are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each release is also published with notes on
[GitHub Releases](https://github.com/sheikahamed17/lifeloom/releases).

## [Unreleased]

## [2.0.0] — 2026-12-26

Merged to `main` since 1.9.0 (#49 to #97). Migrations `0034`–`0039`, applied by the deploy workflows.

### Added
- **Payday months.** Settings → Preferences → Money month → *Start each month on payday* (off by default). "This month" then runs from the last working day of the month before, or from a salary logged up to 7 days earlier, on Money home, budgets and budget alerts, card spend, the money list, analytics and answers. "This month so far" in answers and assistant plans follows it too. Nothing is rewritten, so turning it off regroups history into calendar months. Migration `0034_user_prefs_payday_month.sql`. ([#55](https://github.com/sheikahamed17/lifeloom/pull/55), [#57](https://github.com/sheikahamed17/lifeloom/pull/57))
- **Recurring rules carry an account and an end.** A money rule's entries go on the account it names, and a rule can end after N more payments or on a date. Settings → Recurring has an edit form for each rule, shows the payments left, and lists ended rules separately; giving one more payments restarts it from its next date. Migration `0035_recurring_account.sql`. ([#58](https://github.com/sheikahamed17/lifeloom/pull/58))
- **Card bill payments.** A bank payment can be marked as paying a card's bill (Needs you → *Paying a card bill*, or the entry's menu). It lowers what the card owes and is never spending, so the card's purchases count once. An account can also change type. Migration `0036_money_pays_account.sql`. ([#59](https://github.com/sheikahamed17/lifeloom/pull/59))
- **Loans and card instalment plans.** An account can be a Loan; a recurring rule or an entry's *EMI on…* pays it down, and Cards & debts shows payments left, the end date and what's left to pay. *Add an instalment plan* on a card creates its monthly EMI rule. Migration `0037_loans.sql`. ([#62](https://github.com/sheikahamed17/lifeloom/pull/62))
- **Credit limits,** shared between cards from one bank, and what instalment plans hold on them. Cards & debts shows what's available or how far over the limit a card is, and on a phone the closed *Budgets, debts and goals* row says the card limit left. Migration `0038_credit_limits.sql`. ([#64](https://github.com/sheikahamed17/lifeloom/pull/64), [#72](https://github.com/sheikahamed17/lifeloom/pull/72))
- **The live demo shows payday months:** each reset turns them on and dates the sample salary on the current payday, and also undoes settings visitors changed. ([#56](https://github.com/sheikahamed17/lifeloom/pull/56))
- **`DESIGN.md` and `team-rules.md`** hold the "quiet ledger" look and the project's own design rules; `CLAUDE.md` imports both. ([#52](https://github.com/sheikahamed17/lifeloom/pull/52))

### Changed
- **One entry per payment (twin check).** An imported bank alert and a recurring rule's entry for the same payment (same amount and direction, within 3 days, on a compatible account) become one entry, whichever arrives second. No migration. ([#63](https://github.com/sheikahamed17/lifeloom/pull/63))
- **Account forms ask for today's figure:** the balance today, what a card owes today, or what's left to pay on a loan, instead of a figure from the day the account started. ([#63](https://github.com/sheikahamed17/lifeloom/pull/63))
- **Next.js 16.5.1 with OpenNext Cloudflare 1.21.0.** A `preview/**` branch is now built and uploaded to the demo Worker as a version with no traffic, to check an upgrade before it goes live. ([#73](https://github.com/sheikahamed17/lifeloom/pull/73))
- **HDFC's UPI email alerts are read as payments,** for a savings account and a RuPay credit card alike. From 1 Jan 2027 HDFC emails UPI payments of ₹500 or less instead of texting them, so the email import is the only alert for those. ([#97](https://github.com/sheikahamed17/lifeloom/pull/97))
- Examples, placeholders and tests use made-up card digits and figures. ([#60](https://github.com/sheikahamed17/lifeloom/pull/60), [#61](https://github.com/sheikahamed17/lifeloom/pull/61), [#71](https://github.com/sheikahamed17/lifeloom/pull/71))

### Fixed
- **Offline edits reach every device.** Sync pulls ops in the order the server stored them, paged 500 at a time, not by the writer's clock, so a device that was offline no longer loses its edits for the others. Migration `0039_op_log_arrival_index.sql`. Older app versions keep the old pull. ([#79](https://github.com/sheikahamed17/lifeloom/pull/79))
- **Edits on a device with a slow clock are kept:** a device moves its clock past the ops it pulls, a clock once set far ahead no longer holds changes back, and two edits at once can't share a timestamp. ([#80](https://github.com/sheikahamed17/lifeloom/pull/80))
- **Voice notes recorded offline are kept** and shown once the app is back online; interrupted voice and receipt uploads are retried. ([#81](https://github.com/sheikahamed17/lifeloom/pull/81))
- **The app opens offline after a reload,** using the last signed-in user on that device; signing out forgets it. ([#82](https://github.com/sheikahamed17/lifeloom/pull/82))
- **The app installs for offline use again,** and opens offline up to 30 days after it was last online (it was 24 hours). Since 29 Nov a build file in the precache list stopped the service worker installing on new devices and stopped updates reaching existing ones. ([#87](https://github.com/sheikahamed17/lifeloom/pull/87))
- **Automatic bulk edits never bring back a deleted entry.** Category merge and dedupe, account auto-tagging, "file all like this" and assistant plans (and their undo) could undelete an entry another device had deleted; their fields still apply, but the entry stays deleted. Undo works as before. ([#92](https://github.com/sheikahamed17/lifeloom/pull/92))
- **Sync stays quick as history grows.** Each device keeps an outbox of the ops it hasn't sent yet, instead of reading its whole op log and rewriting a list of every op it ever sent on every round. The list is moved into the outbox once, on upgrade. ([#94](https://github.com/sheikahamed17/lifeloom/pull/94))
- **In the public demo, a visitor's settings stay on their own device** instead of changing them for every visitor. ([#93](https://github.com/sheikahamed17/lifeloom/pull/93))
- **Adding a passkey works on a device signed in more than a day ago:** Settings → Security explains the refusal and emails a fresh sign-in link. ([#95](https://github.com/sheikahamed17/lifeloom/pull/95))
- **The public demo refuses receipt uploads,** like voice and ingest. ([#78](https://github.com/sheikahamed17/lifeloom/pull/78))
- **Money home on phones:** the grouped Needs you row no longer runs past a 320 px screen, and its buttons' spoken names start with their visible words. ([#53](https://github.com/sheikahamed17/lifeloom/pull/53))
- **Edit forms:** the empty credit-limit and held-on-limit fields no longer show an example figure that looked saved. ([#71](https://github.com/sheikahamed17/lifeloom/pull/71))
- **Next.js 16.5.0** made every route answer 500 on Workers; it was reverted, and 16.5.1 came back together with the OpenNext release that supports it. ([#69](https://github.com/sheikahamed17/lifeloom/pull/69), [#73](https://github.com/sheikahamed17/lifeloom/pull/73))

### Accessibility
- **Every page has its own title,** the capture card's fields have names, focus no longer hides behind the phone dock and capture field, focused controls on the green panel and in high-contrast mode get a visible outline, iOS no longer zooms into fields, and reduced motion covers every animation. ([#90](https://github.com/sheikahamed17/lifeloom/pull/90))
- **Undo you can reach:** an Undo notice stays until it's closed, replaced or you tap elsewhere. After a delete or a completed task, focus moves to the next row instead of the top of the page; completing a task says so, with Undo; the editor takes focus when it opens and gives it back when it closes. ([#91](https://github.com/sheikahamed17/lifeloom/pull/91))

### Security
- **Sign out other devices** from Settings → Security, after a confirmation (off in the public demo). ([#95](https://github.com/sheikahamed17/lifeloom/pull/95))
- **Fetching waiting push notifications is now a POST,** so another site can't mark them read. A service worker that hasn't updated yet shows its generic notice until it does. ([#93](https://github.com/sheikahamed17/lifeloom/pull/93))
- **Pages get a per-request script nonce,** so the content security policy no longer allows inline scripts; API responses get `default-src 'none'`. ([#88](https://github.com/sheikahamed17/lifeloom/pull/88))
- **The SMS import endpoint is limited to 60 requests a minute per IP** before it looks up a token, using a Cloudflare rate-limiting binding (`INGEST_IP_LIMIT`). Without the binding, it carries on as before. ([#89](https://github.com/sheikahamed17/lifeloom/pull/89))
- **The PIN lock covers every page,** not only Money and the Assistant: Settings, Analytics, Journal, Habits and Insights now ask for it too (sign-in and setup don't). Unlocking once lasts while you move between pages. ([#86](https://github.com/sheikahamed17/lifeloom/pull/86))
- **Rotating the email/SMS import token is refused from another site,** like the app's other writes. Only the import endpoint itself, which uses its own token, is exempt. ([#86](https://github.com/sheikahamed17/lifeloom/pull/86))
- **Dependency advisories:** cross-spawn raised to 7.1 (critical, lint-time only), terser, minimatch and semver pinned past this month's advisories (build-time only), plus Dependabot minor and patch updates, among them Next.js 16.5.3, OpenNext Cloudflare 1.21.2 and Better Auth 1.7.31. ([#54](https://github.com/sheikahamed17/lifeloom/pull/54), [#68](https://github.com/sheikahamed17/lifeloom/pull/68), [#84](https://github.com/sheikahamed17/lifeloom/pull/84), [#76](https://github.com/sheikahamed17/lifeloom/pull/76), [#85](https://github.com/sheikahamed17/lifeloom/pull/85), [#50](https://github.com/sheikahamed17/lifeloom/pull/50), [#51](https://github.com/sheikahamed17/lifeloom/pull/51), [#67](https://github.com/sheikahamed17/lifeloom/pull/67), [#70](https://github.com/sheikahamed17/lifeloom/pull/70))
- **Static files now get security headers.** Files served straight from Workers static assets (built JavaScript and CSS, icons, the manifest, `sw.js`) never reach `next.config.ts`, so they were sent without the headers pages get. A new `public/_headers` adds `X-Content-Type-Options: nosniff`, `Strict-Transport-Security` and `Referrer-Policy` to them.

### Performance
- **Built bundles are cached for a year.** `/_next/static/*` files are renamed whenever they change, so browsers now keep them (`immutable`) instead of re-checking each one on every visit. `sw.js` and the other files still revalidate.

## [1.9.0] — 2026-11-28

### Security
Fixes from a security test of a local instance (27 Nov 2026). No migration. Two new optional secrets, `OWNER_EMAIL` (recommended) and `VAPID_SUBJECT`; the Deploy to Cloudflare button now asks for both, and the bundled deploy workflow warns when `OWNER_EMAIL` isn't set.

- **Sync can't be broken by one op any more.** The server refuses an op whose payload carries the row's own bookkeeping (`id`, `user_id`, `field_hlcs`, `created_at`, `updated_at`, `deleted_at`), nests more than 32 levels, or has an "always file" list over 1,000 characters; such keys are also never copied when an op is applied, so ones stored earlier are harmless. An op stamped more than a day ahead of the server's clock is held on its device until the clock allows, and the sync cursor never runs ahead of the server's clock (less 5 minutes). One op stamped in the future, or a device whose clock ran ahead, used to hide later changes from other devices. A device skips an op it can't apply, records it, and carries on syncing; before, one such op stopped sync on every device for good. A cursor that isn't a valid one now gets a 400, and `/api/sync` takes only JSON.
- **The public demo is read-only for visitors.** Their edits stay in their own browser; before, anything one visitor synced reached every other visitor.
- **Signing out deletes your data from the browser:** the local database, the app's storage keys and the service worker's caches. If changes haven't synced yet, you're asked first. The service worker no longer caches private API responses (receipts were kept for 30 days and served even after signing out); only exchange rates and your preferences are kept for offline use. Receipts are served with `no-store`.
- **Email/SMS ingest is rate-limited** to 30 calls a minute and 500 a day per user, before any AI call. The forwarder retries on its next run, so nothing is lost.
- **Budget alerts:** one account's category name can no longer appear in another's alert, nor can one account suppress another's alerts; an unknown time zone no longer stops the alerts for everyone. `PUT /api/user-prefs` refuses a time zone the runtime doesn't know.
- **Single owner:** if two sign-in links are verified at the same instant on a fresh instance, only the first account gets a session (the other is removed). New optional `OWNER_EMAIL` secret: with it set, only that address can get a link or an account, even before you've signed in (see SELF-HOSTING.md).
- **Voice uploads** must be audio (checked from the file's first bytes), or they get a 415 before any transcription call.
- **Push:** subscriptions must be an https push-service URL (no http, IP addresses or local names), and the server never sends to a stored one that isn't. The push contact is now your own instance (new optional `VAPID_SUBJECT`, else your instance URL) instead of the maintainer's address.
- **Writes from another site or origin** to the app's own API are refused (by `Sec-Fetch-Site`, else `Origin`).
- **Errors:** "Rebuild server data" reports failed ops with a code, not the database's message; an over-long receipt key gets a 404 and a storage error a clean 502; the setup wizard's AI check fails closed if the database can't be read.
- **The PIN lock** is described as what it is: it keeps the screen private but doesn't encrypt the data in the browser.

### Fixed
- **Categories on a new device:** the one-time duplicate cleanup now merges only copies of a default category (two "Rent", say), with exactly its name and kind. It runs again on every new device, so it used to repeat merges you hadn't asked for: your own categories of the same name, and names that differ only in case or punctuation ("Eating out" and "Eating Out!"). Copies of a default you renamed are merged with each other, no longer into the renamed category, and a merged category keeps the copies' colour (and stays archived if they all were). No migration.

## [1.8.1] — 2026-11-26

Fixes for categories on a new phone or browser. No migration.

### Fixed
- **Categories on a new device:** setting up a new phone or browser (or clearing site data) no longer undoes your category changes. The default categories used to be added before the first sync, and being newer they won over your own edits: a default you had renamed got its old name back and one you had deleted came back, on every device. They are now added only when the account has no categories at all, after the first sync. If that sync fails, the app keeps trying (and tries at once when you're back online), so a new account still gets its categories without a reload. No migration.
- **Categories on a new device:** the one-time duplicate cleanup now leaves alone a category whose name nothing else shares (one you added, or a renamed default). It used to re-create each of them under a new id, which dropped its colour, unarchived it and rewrote every entry filed in it. It also no longer merges a spend and an income category that share a name (a "Gift" you added for spending beside the income "Gift").

## [1.8.0] — 2026-11-26

**Needs you learns how you file a merchant.** An imported entry from a
merchant you always file the same way offers that category in one tap, and you
can tell Lifeloom to file a merchant's new alerts automatically. Migration
`0033_category_rules.sql`, applied by the deploy workflows.

### Added
- **Needs you:** when your last filings at a merchant agree, an imported entry from that merchant offers the category to confirm in one tap ("INDBAZAAR · Usually Groceries · File as Groceries"). Several waiting entries at one merchant share one row ("File all 5 as Groceries", with one Undo), and "One by one" or "Other" still lets you choose. It looks at the latest 3 filings and needs at least 2, all in the same category, so a merchant you file both ways (Swiggy food vs Instamart groceries) keeps asking. Nothing is filed without your confirmation, and nothing new is stored: it works from entries you've already filed. No migration.
- **Always file a merchant under a category:** when you choose a category in Needs you, you can tick "Always file “INDBAZAAR” under Groceries". The other entries waiting at that merchant are filed with it, and new email/SMS alerts from it are filed as they arrive (the push says "Filed under Groceries"). One Undo turns the rule off and unfiles what it filed. Settings → Categories shows each category's merchants ("Files automatically: INDBAZAAR"), and Edit lets you remove one. A merchant has one rule at a time; money in is only filed under an income category, and a credit that may be someone paying you back is never offered a rule. Merging categories carries the rules across. **Migration `0033_category_rules.sql`** (adds `categories.match_merchants`); the deploy workflows apply it.

## [1.7.1] — 2026-11-24

Small fixes to the assistant's plans after 1.7.0. No migration.

### Fixed
- **Assistant:** "the credits from Arun this week are him paying me back" now opens a plan that marks those credits, instead of starting a new repayment. A repayment is recorded directly only when you state a new amount ("Arun paid me 300").
- **Assistant plans:** tasks and notes a plan adds are marked as typed or spoken to match how you asked (they were always marked spoken).
- **Assistant plans:** when other people's shares leave less than half of a spend, the preview says the person owes "part of" it instead of "half".
- **Assistant plans:** a due date or period that the AI writes with a timezone offset ("09:00+05:30") is converted to UTC instead of failing the whole plan.
- **Assistant plans:** the code that writes and undoes a plan moved out of the answer card into `src/lib/plan-write.ts`, which now has tests (skipping, sync between batches, going offline, a write failing part way, Undo leaving edited records alone).

### Changed
- **Router eval (`pnpm eval:router`):** its time limit grows with the number of cases (a fixed 7 minutes ran out), `ROUTER_EVAL_FILTER=<regex>` re-runs only matching cases, and `ROUTER_EVAL_REPORT=<file>` saves the per-case report. Useful on Groq's free tier, where a full run uses most of a day's tokens.

## [1.7.0] — 2026-11-24

**The assistant now understands the people you pay for.** One sentence can say
that a dinner was for Priya, that this week's credits from Arun are him paying
you back, ask what everyone owes you, and add a reminder or a note, all in one
plan. As in 1.6.0, every change is previewed and written only when you tap
**Do it**, and one Undo puts it all back. No migration.

### Added
- **The assistant now handles people, reminders and notes.** In one sentence: "Friday’s dinner at Toit was for Priya, she owes all of it. How much does she owe me now?", or "the credits from Arun this week are him paying me back, and remind me on Sunday to ask for the rest". A plan can now say someone owes you all or half of spends it found, count money in as someone paying you back, tell you what one person or everyone owes you, and add a task or a note. As before, every change is previewed, written only when you tap **Do it**, and undone with one Undo; the AI sees only people's names, never your entries or amounts. Before writing, each new share is checked against the entry as it is now; a bank credit that matches a repayment you already recorded by hand is left for Needs you to merge, so it isn't counted twice; and Undo leaves alone anything you've edited since.

## [1.6.1] — 2026-11-24

A security patch: the Content-Security-Policy that shipped report-only in
1.6.0 is now **enforced** in production. Nothing in the app evaluates strings
as code any more, so the browser refuses scripts, styles, connections and media
from anywhere but the app itself. No migration, no behaviour change.

### Security
- **The Content-Security-Policy is now enforced.** In v1.6.0 the full policy ran report-only, and production reported one violation: zod 4 probes `new Function("")` to decide whether it may compile fast parsers, and the policy forbids evaluating strings as code. zod now runs **jitless** (same results, never evaluates code), set in one wrapper, `src/lib/z.ts`, that every module imports `z` from; ESLint refuses a direct `zod` import. With nothing left to report, production enforces the whole policy: scripts, styles, images, fonts, connections, media and workers only from the app itself (`'unsafe-inline'` stays for Next.js's inline bootstrap), plus the framing and plugin rules. `next dev` keeps the full policy report-only, since hot reload uses `eval`.

## [1.6.0] — 2026-11-24

**One sentence can now do several things.** Ask Lifeloom to "file all the
Swiggy orders in Needs you under Food and show my food budget", and the AI
writes a short plan. Your device runs it over your own data, previews every
change, and writes nothing until you tap **Do it**; one Undo puts the whole
batch back, and the AI never sees your entries or amounts. Yen is now handled
as whole yen everywhere you type or read an amount. This release also carries
the fixes from a security audit of the app: sync refuses impossible values and
works through big backlogs in turns, security headers stop other sites
framing the app, sign-in and the AI endpoints are rate limited in D1, and
uploads are checked by their contents. Migration `0032` is applied
automatically on deploy.

### Added
- **Several things in one sentence.** Ask for more than one thing at once, or for a change to many entries ("file all the Swiggy orders in Needs you under Food and show my food budget", "everything from Uber last month is Transport, tag it work"). The AI writes a short plan from a fixed set of steps (find, total, breakdown, budget, file under a category, move to an account, tag, reply), and your device runs it over your local data.
  - **Nothing changes without your say-so.** Every change is previewed first ("File 6 entries under Food · SWIGGY ×4, ZOMATO ×2 · ₹2,340"), is written only when you tap **Do it**, and one Undo puts the whole batch back.
  - **Your data stays private.** The AI sees only your words and your category and account names, never your entries or amounts, and the figures in the reply are filled in on your device.
  - Single questions and single entries keep their quick path. Spec: `docs/superpowers/specs/2026-11-23-lifeloom-assistant-plans-design.md`.

### Fixed
- **Yen amounts on the capture and edit card.** JPY has no minor unit, but the card treated every currency as having two decimals: a ¥1,500 entry showed as ¥15, and typing 1500 saved ¥150,000. The amount, split parts, shared-with amounts, "your share", "remaining" and the confirm button now all read and write whole yen. Amount text goes through new `amountText` / `parseAmountFor` / `formatMajor` helpers in `src/lib/currency.ts`, which "I paid this for someone" and "Record a payment" now share.
- **Yen amounts in Settings and in answers.** Adding or editing an account's opening balance, a goal's target or saved amount, or a transfer now reads typed yen as whole yen (it used to multiply by 100, so editing a ¥1,500 balance and saving it again made it ¥150,000). The answer cards for questions about your money show yen entries at their real amount instead of a hundredth of it.

### Changed
- **Dependencies.** Wrangler 4.165, Serwist 9.5.15, Better Auth 1.7.27, OpenNext for Cloudflare 1.20.18, Lucide 1.77, jose, tailwind-merge, fast-check and the Workers types, all minor or patch updates.

### Security
- **Sync checks what it stores (security audit, 23 Nov 2026).** `/api/sync` now refuses impossible values before they reach the op log every device syncs from: money amounts that aren't whole, safe, non-negative numbers, currencies that aren't a 3-letter code, unknown directions, dates that aren't dates, tags that aren't text, payloads over 512 KB (`src/lib/op-validate.ts`). A refused op is acknowledged, so a client never gets stuck re-sending it, and the device keeps the last 50 refusals with their reasons (`sync_meta.rejected_ops`). Text lengths are left to the app, so a real edit is never dropped.
- **Big backlogs sync in turns.** The server handles at most 50 ops per request (the batch size the app already uses for D1 since the August 1102 incident) and acknowledges only those; the client sends 50 at a time and keeps going. An older app version that sends everything still catches up, instead of one huge request running past Worker and D1 limits. Ops a device pulled are no longer pushed back, and the sync cursor is now the newest op actually sent, so an op written mid-request can't be skipped.
- **The server copy can't be overwritten across users.** The projection upsert now only updates a row owned by the same user, so an op that reuses another user's entity id is a no-op (`src/lib/materialize.ts`). Not reachable on a single-owner instance today; it closes the gap before it could matter.
- **Security headers on every response (security audit, 23 Nov 2026).** The app can no longer be framed by another site (`X-Frame-Options: DENY` and CSP `frame-ancestors 'none'`). Also: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS (this host only), a `Permissions-Policy` that allows only the microphone and camera the app uses, `Cross-Origin-Opener-Policy: same-origin`, and no more `X-Powered-By`. A full script/style CSP runs in report-only mode first, so it can be enforced once production shows no violations.
- **Rate limits that hold across Workers (security audit, 23 Nov 2026).** Sign-in links (5 a minute per IP) and other auth calls are now counted in D1 (migration `0032`, `src/lib/rate-limit.ts`), not per Worker isolate; session checks skip it so page loads stay fast. The paid AI endpoints have a per-user limit too: 30 captures, 20 recordings and 10 receipt scans a minute, 10 insight generations an hour, answered with `429` and `Retry-After`; the sign-in page and the capture box say so instead of "sent" or "couldn't reach the AI". The counter fails open on a database error, so it can never lock the owner out.
- **`/api/setup/verify-ai` is closed after setup.** It answers anyone only while no account exists (the first-run wizard runs before sign-in), and after that only the signed-in owner, so nobody else can make the server call Groq with your key.
- **Uploads checked by their contents.** A receipt must really be a JPEG, PNG, WebP or HEIC by its first bytes, whatever type it claims, and is stored and served as what it really is. Voice recordings over 10 MB are refused before they reach Whisper.
- **No internals in error replies.** The AI, voice and receipt routes answer failures with a plain message and keep the details in the server log. The push-subscription upsert now only updates the same user's row.

## [1.5.0] — 2026-11-20

Shared expenses now follow the money where it actually moves: your bank
alerts. Mark an imported spend as **paid for someone** right in Needs you, and
when their UPI credit arrives, Needs you asks whether it's them **paying you
back**. Partial repayments, money someone gives you before you've spent it,
and money you hand back all net out per person on the People page, and none of
it is ever counted as income or spending. The repository is also locked down:
every Dependabot, code-scanning and secret-scanning alert is cleared, with a
weekly audit, grouped Dependabot updates and private vulnerability reporting.
Migration `0031` is applied automatically on deploy.

### Added
- **Repayments from bank alerts, partial repayments, and money held for someone** (migration `0031`).
  - **Bank credits:** when a UPI or bank credit arrives from someone who owes you, Needs you asks "Arun paying you back?". It suggests a person only when the sender matches their name or a bank name you confirmed before, and never converts on its own. Confirming counts the credit as a repayment, not income, and can remember the bank's wording ("ARUN KUMAR S") for next time.
  - **Partial repayments:** any amount works. Arun owes ₹10,000, sends ₹3,000, and the People page shows "₹3,000 paid, ₹7,000 left".
  - **Paid before you spent:** money from someone who owes you nothing shows as "you hold ₹X of theirs", and a later "I paid this for someone" uses it up. Money you hand back can be marked "I was giving back someone's money" in Needs you, or recorded on the People page.
  - **Record a payment** on the People page picks the bank credit it arrived as, or records cash. Typed or spoken "Arun paid me 300" now records a repayment of any amount, not only an exact match. A bank alert for money you already recorded by hand is offered as the same payment, so it counts once.
  - **How it's stored:** a repayment is a real money entry tagged with `settles_person_id`. Account balances include it; income, spending, budgets, analytics and the digest leave it out. People learn `match_names`.
- **"I paid this for someone" in Needs you.** An imported bank or card spend can now be marked as paid on someone else's behalf right where you pick its category: choose the person (or add someone new) and how much they'll pay back, the whole amount by default. Their part leaves your spending and shows on the People page and the Owed widget until they pay; Undo removes it. When an entry is shared with one person, the edit card also has a one-tap "*Name* pays it all".
- **Architecture diagrams in the README.** Three SVGs in `docs/architecture/` replace the ASCII sketch: how the pieces fit together, the capture / ask / import paths, and how op-log sync with per-field last-writer-wins converges. They follow the app's palette and switch to a dark version with your system theme.
- **`SECURITY.md` and private vulnerability reporting.** Reports go through the repository's Security tab as a private advisory instead of a public issue; the policy lists what's in scope and response times.
- **Security audit workflow.** `.github/workflows/security-audit.yml` runs `pnpm audit` on every PR that changes dependencies and every Monday, and fails on any moderate or higher advisory. It never gates Deploy.
- **Dependabot version updates.** `.github/dependabot.yml` opens a few grouped PRs a week (dev and production minor/patch bumps, plus monthly GitHub Actions updates); majors of Next.js, React and Better Auth are left for planned upgrades. Never auto-merged, because merging deploys.

### Changed
- **"Arun paid me 300" records a repayment of any amount.** It used to settle only whole shares whose total matched exactly, and opened the People page otherwise. The card now says what's left, or what you'll hold for them.
- **People page.** Each person shows "owes you" and/or "you hold … of theirs", part-paid debts show what's left, **Record a payment** and **Record money you gave back** sit on the card, and marked-paid shares and repayments share one **History** list. **Mark paid** stays for debts that no repayment is partly covering.
- **Dependencies.** Next.js 16.4.6, React 19.3.1 and Better Auth 1.7.22 with the other production and dev tooling minor/patch updates; GitHub Actions move to `actions/checkout` and `actions/setup-node` v7, `pnpm/action-setup` v6 and `cloudflare/wrangler-action` v4.

### Fixed
- **A repayment from a bank alert no longer counts as income or twice in your balance.** A UPI credit from someone paying you back used to land as income, and marking their share paid on the People page then added the same money to the account a second time. The credit itself is now the repayment.

### Security
- **Cleared every code-scanning alert from CodeQL's extended suite.** Third-party actions are pinned to commit SHAs (Dependabot updates the SHA and its version comment together), the demo-reset workflow's token has no permissions, and `pnpm dev:demo` creates `.dev.vars` in one step so it can never overwrite a file that appeared in between.
- **Cleared the last three Dependabot alerts; `pnpm audit` reports no known vulnerabilities.**
  - `minimatch` 10.x (moderate, denial of service through glob-part amplification; fixed only in 11.x) is moved onto 11.0.3 by a major-scoped override. Its only 10.x users, typescript-eslint and ts-morph, call just `minimatch()`; 11 removed only the `AST` and `makeRe` exports.
  - `fast-xml-parser` (low, quadratic CPU on unterminated stop-node tags) moves to 5.12.1, in OpenNext's AWS SDK, through a version-scoped override.
  - `deepmerge` (low, prototype poisoning, no patched release) is gone. It came only from the `shadcn` CLI, which the app installed for a single stylesheet; that stylesheet is now vendored as `src/app/shadcn-tailwind.css` and the CLI runs on demand with `pnpm dlx shadcn@4 add <name>`. This drops about 1,000 lines from the lockfile.
- **Secret scanning with push protection is on**, alongside GitGuardian: a push that contains a recognised API key is blocked before it reaches GitHub. CodeQL now runs the extended security query suite.

## [1.4.0] — 2026-11-16

Pulse is now **Lifeloom**, with **shared expenses** (your share vs. what others
owe you, with repayments that are never income) and **account auto-pick v2**,
so imported bank and card alerts land on the right account with no setup
beyond naming it. Every screen is redrawn in the **"quiet ledger"** look,
built from shadcn/ui components after a five-band UX pass. Security hardening
locks sign-in to the instance's owner and clears 83 of 86 dependency
advisories, and server-projection fixes let D1 hold every category and entry
in your history. Migrations `0027`–`0030` are applied automatically on deploy.

### Added
- **UX pass, Band 1: fix what reads as broken.** Insights no longer shows "Spend ₹NaN" (a missing figure renders "—"), the frosted glass blurs in Chromium again, Analytics fills on first load because background sync now runs on every signed-in page, there's a styled not-found page with a way back, emoji glyph inputs no longer clip, and dates share one format ("10 Nov 2026"). ([bd3361f](https://github.com/sheikahamed17/lifeloom/commit/bd3361f))
- **UX pass, Band 2: close the capture loop.** Every save says what happened ("Saved −₹120 · Dining", "Task added: “Call mom”") with **Undo** and a scroll-to and flash of the new row, and a capture switches to the matching tab. Unrecognised input is kept in the field with examples and "Add it manually" instead of being wiped. Rows open for edit on tap and gain a ⋯ **row menu** (Edit, Edit recurring rule, Stop reminding, Delete) that works with the keyboard; swipe-to-delete stays. ([de11ecd](https://github.com/sheikahamed17/lifeloom/commit/de11ecd))
- **UX pass, Band 3: Money home is "Needs you first", and the Dashboard merges in.** Imports missing a category or an account sit at the top with *Set category* / *Which account is •1234?* inline; below them, this month's spend, budgets, what's owed to you and a fresh digest, with the full Overview (Spent, Budgets, Owed, Cards & debts, Accounts, Upcoming, Goals) one tap deeper on phone and in the right column on desktop. `/dashboard` now redirects to Money home. Sign out and "Signed in as" move to Settings → Account, and each list has one Filter button. ([4e80e32](https://github.com/sheikahamed17/lifeloom/commit/4e80e32))
- **UX pass, Band 4: one visual system, one page shell.** Colours come only from design tokens (an ESLint rule rejects raw Tailwind palette classes), there's a 12 px type floor, 40 px controls, two corner radii, Lucide interface icons, and every inner page (Settings, Habits, Journal, Insights, Assistant) uses the same `PageShell` with one back link and one title. Archive and delete on settings lists offer Undo. ([4da68ae](https://github.com/sheikahamed17/lifeloom/commit/4da68ae))
- **UX pass, Band 5: charts that fill their card.** Charts used to scale a fixed drawing, filling ~40% of a wide card and shrinking labels to ~7 px on phones. They now draw at the measured width with true-size labels, thinned period ticks, a *Show table* toggle, hover titles and an `aria-label` summary on every chart; the palette is unchanged. ([00ea84c](https://github.com/sheikahamed17/lifeloom/commit/00ea84c))
- **The full shadcn/ui component set** — 44 components (base-nova) plus cmdk, next-themes, react-day-picker and sonner. ([bee26f4](https://github.com/sheikahamed17/lifeloom/commit/bee26f4))
- **Local development works out of the box.** `pnpm dev` initialises OpenNext's local Cloudflare bindings, fixing the `getCloudflareContext` crash in the middleware, and the new `pnpm dev:demo` applies local migrations, writes a git-ignored `.dev.vars` and seeds the demo data for a fully populated local instance. ([18da3a2](https://github.com/sheikahamed17/lifeloom/commit/18da3a2))
- **Shared expenses — "my share" and who owes you.** Pay the whole rent, dinner or bill and record who owes part of it: the money chip gains *Share with…* (pick or type a name; equal split by default, amounts editable, "Your share" shown live). Spend totals, budgets, analytics, the forecast, "ask your data" and the weekly digest count only **your share**, while account balances keep the full payment. A repayment is marked paid on the new **Settings → People** page (or by saying *"Arun paid me 10000"*): it tops up the account you pick and is **never recorded as income** — a settlement is a state change on the debt, not a transaction. Money rows show *you ₹10,000 · of ₹20,000* with a per-person pill; an **Owed to you** card on Money home lists who still owes what; the digest adds an owed line. Capture understands *"rent 20000 split with Arun"* and *"dinner 2400 shared with Arun and Priya"* (new router intent `settle_share` for repayments). Two new synced entity kinds, `person` and `expense_share`; migration `0030`, applied on deploy. Design: `docs/superpowers/specs/2026-11-09-lifeloom-shared-expenses-design.md`.
- **Split an entry you've already saved.** The money chip's *Split* is now available when editing too (long-press → Edit), not only on a brand-new capture. The saved entry becomes the first part, keeping its id, receipt and history, and the other allocations are created alongside it in the same split group — the same N-entries shape a fresh split writes, so budgets, analytics and balances need no special handling. Splitting a part of an existing split adds to that group rather than starting a second one. Pure planner `planSplitOfExisting` in `src/lib/split-edit.ts`, with tests.
- **Account last-4 in the name is auto-matched.** An account named like *"Rewards Card 7392"* now catches alerts for that card with no hints configured; hints remain for extra numbers or keywords (e.g. a bank account's debit-card digits). ([3a0f018](https://github.com/sheikahamed17/lifeloom/commit/3a0f018))
- **"Which account?" for unknown cards.** An imported alert from a card number no account knows shows a `•1188 — which account?` pill; one tap tags it, saves the number as that account's hint, retags the card's other untagged alerts, and offers undo. ([f364d06](https://github.com/sheikahamed17/lifeloom/commit/f364d06))
- **Past-alerts backfill.** Settings → Accounts → *Past alerts* tags earlier SMS/email entries that now match an account; it re-syncs first, never overwrites a chosen account or touches deleted entries, and writes in batches of 50. ([f364d06](https://github.com/sheikahamed17/lifeloom/commit/f364d06), [101c602](https://github.com/sheikahamed17/lifeloom/commit/101c602))
- **Default account.** Star an account in Settings → Accounts; new manual, voice, and receipt entries start on it (an explicit pick — including "No account" — wins; edits and imported alerts never use it). New `accounts.is_default` column, migration `0027`. ([7c76039](https://github.com/sheikahamed17/lifeloom/commit/7c76039))
- The live demo now showcases all of the above: accounts named with their last-4, a starred default, auto-tagged email/SMS alerts, one unknown card, and one untagged past alert.

### Changed
- **New look: the "quiet ledger".** Every screen is redrawn: Schibsted Grotesk type, an off-white ground with green-black ink, ruled lists in place of cards, one green summary panel per screen for the headline number, white rows only for things waiting on you, letter squares in place of emoji, and a dark floating tab dock on phones with the capture field fixed above it. Orange marks only what needs attention; blue marks money coming in; spend amounts are plain ink. All controls are shadcn/ui components. The separate dashboard is gone: accounts, upcoming payments, goals and "owed to you" now live on Money home, and `/dashboard` redirects there so old bookmarks still work. ([69cc2de](https://github.com/sheikahamed17/lifeloom/commit/69cc2de)) Behaviour changes that came with it: the review queue saves with a **Save** button instead of on pick, the sign-in email form is always visible, and the task filter "Completed" is now "Done". No data or schema changes; stored emoji are kept but no longer drawn.
- **Logo recoloured to match.** The weave mark keeps its shape and drops the blue-cyan gradient and glow: off-white threads on a flat green-black tile in `public/logo.svg`, the favicon, the Apple touch icon and the PWA icons; drawn alone in ink inside the app. `pnpm gen:icons` now also regenerates `favicon.ico`. The PWA theme and background colours are `#F2F3EE`.
- **New logo: the Lifeloom weave.** The concentric-circle "pulse" mark is replaced by a 3×3 interlace of warp and weft threads in the brand gradient, with transparent gaps at the crossings so it reads on any background. Updated everywhere the mark appears: header and login component, `public/logo.svg`, the SVG favicon, `favicon.ico`, the Apple touch icon and the PWA icons (`scripts/logo-icon.svg` is the source; `pnpm gen:icons` regenerates the PNGs).
- **Renamed to Lifeloom.** The product name shown in the app, PWA manifest, sign-in email, notifications, passkey prompt and docs is now *Lifeloom*. Nothing operational changed: the production and demo URLs, Worker, D1 and R2 names, sign-ins, passkeys, backups (`app: "pulse"`), ingest tokens and the Apps Script/Shortcut names are all untouched. New self-hosted copies are created as `lifeloom` / `lifeloom-receipts` by the template config. The GitHub repository is now `sheikahamed17/lifeloom`; the old URL and existing clones redirect.
- **Every screen rebuilt from shadcn components only.** Hand-built buttons, inputs, selects, menus, pills, toggles, tables, the toast, the search box and the filter panel are now shadcn components (toast is sonner with Undo, search is a Command dialog, filters a Popover, row menus a DropdownMenu). A lint rule bans raw `<button>`, `<input>`, `<select>`, `<textarea>`, `<table>`, `<dialog>` and `<label>` outside `src/components/ui`, so they can't creep back. ([d7314b0](https://github.com/sheikahamed17/lifeloom/commit/d7314b0))
- **`src/components` reorganised into feature folders** — `layout`, `providers`, `capture`, `money`, `tasks`, `learning`, `notes`, `insights`, `shared`, plus `ui`, `charts` and `setup`; `CLAUDE.md` documents where each new component goes. ([25952d6](https://github.com/sheikahamed17/lifeloom/commit/25952d6))
- **Development no longer fights a stale service worker.** `pnpm dev` removes any service worker and caches a production preview left on `localhost:3000` (they served stale files and fought hot reload), and Serwist is off outside production, so `public/sw.js` is no longer rewritten on every compile. Production behaviour is unchanged. ([a8d0679](https://github.com/sheikahamed17/lifeloom/commit/a8d0679))
- **Stricter, safer account matching.** A card/account number only matches where an alert uses it as one (`ending 7392`, `A/c XX4821`, `**6604`, `Card no. XX…`) — never an amount, date, or UPI reference. A number match beats a keyword match, and an alert that still matches more than one account is now left untagged instead of going to the oldest account. ([3a0f018](https://github.com/sheikahamed17/lifeloom/commit/3a0f018))

### Fixed
- **No `ConstraintError` when two syncs apply the same op.** Two overlapping syncs that received the same server op both passed the "already applied?" check, and the second insert threw *Key already exists* (seen as a DexieError when moving from `/app` to `/settings`, made likelier by the new app-wide background sync). The check now runs inside the write transaction, the device-id and mark-synced paths get the same treatment, and background sync skips its tick while the tab is hidden. ([bfd46d1](https://github.com/sheikahamed17/lifeloom/commit/bfd46d1))
- **Ops pushed together are applied in clock order.** A device's backlog could carry a create and a later update or delete of the same row in one sync; the server applied them in arrival order, so the update could fail its insert and be dropped (the pull side was already ordered). Both the client's outgoing batch and the server's apply loop now order by HLC.
- **Buttons inside swipeable rows ignored mouse clicks.** *Set category*, *Delete*, *receipt*, *≈ convert*, *which account?*, task complete and every other control inside a money, task, learning or notes row did nothing when clicked with a mouse (taps on touch screens still worked). The row took pointer capture on every press so a swipe could keep receiving move events, and Chrome retargets the `click` that follows a capture to the capturing element — the row — so the button never saw it. The row now captures the pointer only once a horizontal swipe is under way; taps never capture, so clicks land on the button again. Swipe-to-delete and long-press are unchanged. ([`captureStartsOn`](src/lib/gesture-swipe.ts) with tests.)
- **The demo's "total spend this month" example crashed the page.** The canned demo answer shipped a money query plan with no period, and the answer card filters on `period.from`/`to`, so both the capture bar and the Assistant fell into the error boundary with `Cannot read properties of null (reading 'from')`. The canned plan now carries the current calendar month like a real Groq-built plan does, and `isQueryPlan` rejects any money plan without a period so a malformed response can no longer reach the card. Demo mode only; production never used canned plans.
- **Tags were re-JSON-encoded on every partial update in the server database.** Any update that didn't touch an entry's tags (setting a category or account, completing a task) wrapped the stored tags in another JSON layer, doubling their size each time; the weekly digest then reported characters like `"` and `[` as top learning tags. Writes now encode exactly once, damaged rows heal on their next write (or all at once via Settings → Rebuild server data), and the digest reads any depth correctly. Server projection only — on-device data was never affected. ([e3a02f8](https://github.com/sheikahamed17/lifeloom/commit/e3a02f8))
- **Most categories — and the entries using them — never reached the server.** The server's categories table required a unique name per kind and counted deleted rows, but the op-log legitimately holds same-name categories (each device seeded the defaults under its own ids; the app then deleted the extras). Whichever copy landed first — often one later deleted — blocked the live category of that name, and every money entry or recurring rule pointing at it then failed its category foreign key: on one real history, 551 of 1,218 ops, leaving 0 of 21 live categories and 41 of 310 entries categorised server-side. Budget alerts and the weekly digest lost categories, and voice/receipt capture (which offers the AI your live categories) saw none. Migration `0029` drops the constraint (display already merges same-name categories); run Settings → Rebuild server data once after updating.
- **HTTP 503s on the Workers Free plan.** The Better Auth 1.7 upgrade re-checked the database schema on every request (~4× the CPU of a session check), pushing pages, sync and Settings → Rebuild server data past the free plan's 10 ms CPU limit. The check is now off at runtime and runs in CI against the real migrations instead. ([60f825e](https://github.com/sheikahamed17/lifeloom/commit/60f825e))
- **Rebuild server data stalled partway on the free plan.** Cloudflare only tolerates *occasional* CPU overruns, and every request carries a fixed framework cost above 10 ms, so a long run of small batches got cut off. The rebuild now sends few, large batches (50 ops) spaced 2 s apart; on a 503 it says it's waiting, cools down (15 s → 60 s), retries a smaller batch from the same spot, and grows back once requests succeed. A batch that still fails leaves a *Continue rebuild* button that resumes where it stopped.
- **Voice and receipt capture picked a same-name category at random.** When the server held more than one live category with the same name, capture took whichever row the database returned first, so the same receipt could land on different copies. Capture now uses one category per name and kind, chosen the same way every time: the canonical id the client-side cleanup keeps, otherwise the oldest. The AI is also offered each name only once.
- **Voice transcribe-only requests closed their stream twice** ([#13](https://github.com/sheikahamed17/lifeloom/issues/13), reported by Matt Abate). The second close threw inside the stream. Usually the client still got its transcript and the runtime logged an exception, but if the handler finished before the client started reading, the error dropped the transcript entirely. It now closes once.
- **Responsive layout across all devices and screen sizes.** Two bugs made the app render poorly off phone-width: (1) on `/app`, the grid/flex content column defaulted to `min-width: auto`, so the header (logo + nav icons + Sign out) and capture bar refused to shrink and forced a ~120px horizontal scroll on narrow phones (and pushed the sidebar off-screen at tablet width) — fixed with `min-w-0` + `flex-wrap` so they reflow, plus a global `overflow-x-clip` safety net; (2) every page except `/app` (dashboard, analytics, all of settings, habits, journal, insights) was hardcoded to a fixed 448px column with no responsive breakpoints, stranding content in empty space on tablets/laptops — they now widen to a comfortable centered column on larger screens (`md:max-w-3xl`). On `/app`, the two-column layout (content + sidebar) now starts at `lg` instead of `md`, so tablet-portrait widths get a clean single-column view with the bottom tab bar instead of a cramped, overlapping two-column grid. No behavior or data changes.
- **SPENT · month breakdown no longer truncates category names.** Each row capped the category label to a fixed 48px column with an ellipsis ("Gro…", "Sub…", "Sna…"); labels now render in full (no shrink, no ellipsis) and the progress bar flexes to fit the remaining space. Applies everywhere the card appears (money sidebar, mobile card, dashboard widget).

### Security
- **Only the owner can sign in.** Lifeloom is single-user, but nothing enforced it: anyone who could reach the login page could request a magic link, and the instance stayed private only because Resend's sandbox sender can't email anyone but the Resend account. Verifying a sending domain would have let anyone create an account.
  - The first account (the setup wizard) is now the only one, and sign-in links go only to that account.
  - For any other address the login page answers the same way, just as fast, so it doesn't reveal yours. To make that hold, the owner's sign-in email is now sent just after the reply: a Resend failure no longer shows on the login page, it's logged as `[magic-link] email send failed` instead. The setup wizard still shows it.
  - Creating a second user is refused outright, including from a link issued before the owner existed.
  - If you share one instance with others, which SELF-HOSTING used to suggest, existing accounts keep signing in, but no new ones can be added.
  - SELF-HOSTING explains how to change the owner's email.
- **Cleared 83 of 86 dependency advisories** (`pnpm audit`: 5 critical and 31 high down to 0 and 0). `next` `16.3.5 → 16.4.3` (three critical RCEs, SSRF, DoS, cache poisoning), Better Auth and its Kysely and passkey packages `1.6.23 → 1.7.15` together (critical "OAuth state usable as a magic link"), `@opennextjs/cloudflare` `1.20.15` (middleware bypass), plus `zod`, `vitest`, `vite`, `wrangler` and raised override floors. The three left have no patched release on the lines in use and affect build and lint tooling only. A new test signs in by magic link through the real auth config on the real migrated schema, so a schema drift fails CI. ([002aef8](https://github.com/sheikahamed17/lifeloom/commit/002aef8))
- **Build tooling moved onto glob 14** ([GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), moderate). OpenNext's Cloudflare adapter, its minifier and both Serwist packages pulled glob 10.x and 13.x, which have no patched release; pnpm overrides move them onto the 14.x the project already uses. Build-time only: glob never ships in the Worker.

## [1.3.0] — 2026-09-16

A public **live demo**, a **first-run setup wizard** for self-hosters,
**GitHub-template** conversion, and a README **screenshot gallery** populated
with eight screens from the live demo. No schema migrations, and production
behavior is unchanged — every demo and setup path is independently gated.

### Added
- **Live demo.** A public, shared, read-mostly demo instance (`pulse-demo`) runs the same codebase behind a `DEMO_MODE` flag: every visitor is auto-signed-in as a shared demo user over realistic seeded data (no login/signup), AI runs on canned responses (no quota used), ingest/push/export are disabled, and a 4-hour cron wipes + reseeds. Its D1/R2 are isolated from production, and every destructive path independently checks `DEMO_MODE`, so production is untouched. Linked from the README. ([496bbf2](https://github.com/sheikahamed17/lifeloom/commit/496bbf2))
- **First-run setup wizard.** A freshly deployed instance routes every request to a `/setup` wizard until an owner account exists in D1, so a new self-hoster's first action is creating their account — not editing files or running commands. Steps: welcome → create account (email magic-link) → verify the Groq key actually works (a real pass/fail check) → optional email auto-import → done, then into the app. The gate is enforced in middleware from the `user` table (not a cookie), so a deep link can't slip past it, and it never reappears once an owner exists. ([a8623aa](https://github.com/sheikahamed17/lifeloom/commit/a8623aa))

### Changed
- Converted the repository to a **GitHub template** — visitors can click "Use this template" to create their own independent copy. Docs (README, SELF-HOSTING, CLAUDE.md) now lead the "get your own copy" path with the template step, complementing the existing one-click deploy and manual paths. ([1c45cb1](https://github.com/sheikahamed17/lifeloom/commit/1c45cb1))
- **README:** added the Pulse logo to the hero and a **Screenshots gallery** — eight screens (capture · money · tasks · learn · notes · habits · analytics · assistant) captured from the live demo and shown expanded near the top, with a capture guide in `docs/screenshots/`. ([02a805d](https://github.com/sheikahamed17/lifeloom/commit/02a805d))

## [1.2.0] — 2026-09-16

One-click "Deploy to Cloudflare" with automatic D1 migrations, two security
sweeps (Dependabot + CodeQL), a crash fix and a scaling fix, render-performance
memoizations, and a bundle-measurement tool. Each change shipped to production
behind the CI + Cloudflare deploy pipeline on merge to `main`.

### Added
- **One-click "Deploy to Cloudflare" button** with **automatic D1 migrations on every deploy** (first and subsequent). The button provisions a fresh, isolated D1 database and R2 bucket in the visitor's own Cloudflare account, prompts for secrets, runs the migrations, and deploys. Implemented via an id-less `wrangler.toml` template plus a `wrangler.prod.toml` for CI, a `deploy` npm script that runs `wrangler d1 migrations apply` before `wrangler deploy`, `.dev.vars.example` for secret prompting, and a `cloudflare.bindings` help block. CI now validates every migration against an ephemeral local D1. ([ac49752](https://github.com/sheikahamed17/lifeloom/commit/ac49752))
- **`pnpm bundle:report`** — a dev tool that measures per-route First Load JS (gzip transfer size, split into framework / polyfill / app code) from the real build output, since Turbopack prints no size table. ([5233e4c](https://github.com/sheikahamed17/lifeloom/commit/5233e4c))

### Changed
- **Performance:** memoized hot render paths — the habits dashboard widget's per-habit streak computation, global search, and the notes/learning list filter+sort. ([e4e92b4](https://github.com/sheikahamed17/lifeloom/commit/e4e92b4))
- **Docs:** README refreshed to cover one-click deploy, auto-detect-account on alert imports, SMS auto-ingest, and manual exchange-rate overrides. ([17bda58](https://github.com/sheikahamed17/lifeloom/commit/17bda58))

### Fixed
- **Crash on tag-filtered learning/notes with legacy or imported rows.** A learning/note row synced or imported without a `tags` field would crash the page when filtered by tag; all tag paths (filters, lists, query-exec) are now guarded with `(tags ?? [])`, with regression tests. ([e4e92b4](https://github.com/sheikahamed17/lifeloom/commit/e4e92b4))
- **`/api/fx/rates` could 500 on many currencies.** The `targets` query parameter was uncapped and could exceed Cloudflare D1's 100-bound-parameter limit; the `IN` query is now chunked to ≤90. ([e4e92b4](https://github.com/sheikahamed17/lifeloom/commit/e4e92b4))

### Security
- **Cleared 11 Dependabot alerts** (4 critical, 2 high, 5 moderate): `next` + `eslint-config-next` `16.2.11 → 16.3.5` (two critical advisories), `vitest` + `@vitest/coverage-v8` `→ 4.1.11`, and transitive floors for `browserslist`, `qs`, and `baseline-browser-mapping`. ([9644522](https://github.com/sheikahamed17/lifeloom/commit/9644522))
- **CodeQL:** added least-privilege `permissions: contents: read` to the CI workflow, clearing a medium "workflow does not contain permissions" finding. ([e4e92b4](https://github.com/sheikahamed17/lifeloom/commit/e4e92b4))

## [1.1.0] — 2026-09-15

Splits, recurring transfers, cards & debts, salary reminder, and the journal
domain, plus two production fixes (sync-500 on large backlogs; money add-form
crash). Schema migrations `0023 → 0026`. Test suite at 1,257.
See the [v1.1.0 release notes](https://github.com/sheikahamed17/lifeloom/releases/tag/v1.1.0).

## [1.0.0] — 2026-08-28

First stable release — the clean starting line.
See the [v1.0.0 release notes](https://github.com/sheikahamed17/lifeloom/releases/tag/v1.0.0).

[Unreleased]: https://github.com/sheikahamed17/lifeloom/compare/v2.0.0...main
[2.0.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.9.0...v2.0.0
[1.9.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/sheikahamed17/lifeloom/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.7.1...v1.8.0
[1.7.1]: https://github.com/sheikahamed17/lifeloom/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/sheikahamed17/lifeloom/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/sheikahamed17/lifeloom/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/sheikahamed17/lifeloom/releases/tag/v1.4.0
[1.3.0]: https://github.com/sheikahamed17/lifeloom/releases/tag/v1.3.0
[1.2.0]: https://github.com/sheikahamed17/lifeloom/releases/tag/v1.2.0
[1.1.0]: https://github.com/sheikahamed17/lifeloom/releases/tag/v1.1.0
[1.0.0]: https://github.com/sheikahamed17/lifeloom/releases/tag/v1.0.0
