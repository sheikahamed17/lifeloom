<div align="center">

<img src="public/logo.svg" alt="Lifeloom logo" width="88" height="88" />

# Lifeloom

**A local-first personal life-OS — money, tasks, learning, and notes in one place, captured by voice or plain language and synced across your devices.**

Ask *"how much did I spend on food this month?"* out loud and hear the answer. Snap a thought before it's gone. Get a weekly AI digest of your own life. All of it runs on your own free-tier cloud, offline-first, installable as an app.

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20D1%20%C2%B7%20R2-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)](#install-it)
[![Tests](https://img.shields.io/badge/tests-1850%20passing-3FB950)](#testing)
[![Release](https://img.shields.io/github/v/release/sheikahamed17/lifeloom?color=6E7BFF&label=release)](https://github.com/sheikahamed17/lifeloom/releases)

<br/>

**[▶ Try the live demo →](https://pulse-demo.sdsheikahamed.workers.dev)** — fully seeded with sample data, no sign-up. Resets every 4 hours. Its money month starts on payday (the last working day of the month before); turn that off in Settings → Preferences → Money month to compare with calendar months.

<br/>

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sheikahamed17/lifeloom)

**Deploy your own private instance in one click** — your Cloudflare account, your data, your keys.<br/>
Or [set it up manually →](./SELF-HOSTING.md)

</div>

---

## Why Lifeloom

Most life-trackers make you fill in forms. Lifeloom flips it: you **say or type one line** — *"lunch 240"*, *"finish the deck by friday"*, *"idea: batch the FX cron"* — and the AI files it in the right place. Your data lives **in your browser first** (so it's instant and works offline) and syncs to a database **you own**. There's no shared backend, no ads, no data mining — one instance per person, running on free tiers that comfortably fit a single user.

## Screenshots

> Captured from the [live demo](https://pulse-demo.sdsheikahamed.workers.dev) — real synthetic data, one instance, no login. See the [capture guide](docs/screenshots/README.md) to refresh them.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/capture.jpg" alt="Money home: the month's spend in a green summary panel, Get started and Needs you, with the capture field above the tab dock" width="200" /><br/><sub><b>Capture</b> — one line, any domain</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/money.jpg" alt="Money tab: where the month's spend went, upcoming payments and accounts as ruled lists" width="200" /><br/><sub><b>Money</b> — where it went, what's coming</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/people.jpg" alt="Settings, People: who owes you from shared expenses, with Mark paid" width="200" /><br/><sub><b>People</b> — shared expenses & who owes you</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/tasks.jpg" alt="Tasks with projects, due dates and nested sub-tasks" width="200" /><br/><sub><b>Tasks</b> — projects & sub-tasks</sub></td>
    <td align="center"><img src="docs/screenshots/learn.jpg" alt="Learning log with tagged entries grouped by week" width="200" /><br/><sub><b>Learn</b> — tagged learnings</sub></td>
    <td align="center"><img src="docs/screenshots/notes.jpg" alt="Notes with search and tags" width="200" /><br/><sub><b>Notes</b> — search & tags</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/habits.jpg" alt="Habits with streaks and schedules" width="200" /><br/><sub><b>Habits</b> — streaks & schedules</sub></td>
    <td align="center"><img src="docs/screenshots/analytics.jpg" alt="Analytics: net worth over time and unusual spending" width="200" /><br/><sub><b>Analytics</b> — net worth & anomalies</sub></td>
    <td align="center"><img src="docs/screenshots/assistant.jpg" alt="AI assistant: the ask-your-data prompt with example questions" width="200" /><br/><sub><b>Assistant</b> — ask your data</sub></td>
  </tr>
</table>

## Highlights

- 🎙️ **Voice & natural-language capture** — one field for everything; the AI routes it to the right domain and fills the fields.
- 💬 **Ask your data** — read-only natural-language questions across all four domains (*"total spend last week"*, *"what's overdue?"*), answered by voice or text — or kept going as a conversation with the AI assistant.
- 💰 **Accounts & net worth** — balances across your accounts (assets and debts), a derived net-worth figure, and how it's moved over time.
- 📴 **Local-first & offline** — every entry is written to on-device storage first, then synced. No spinner waiting on the network.
- 🔐 **Passkey (Face ID) sign-in, owner only** — plus a local PIN lock and a durable session; magic-link fallback. Your instance has exactly one account (the one the setup wizard creates); nobody else can request a sign-in link or create a second user. The PIN keeps the screen private; it doesn't encrypt the data stored in the browser. Signing out deletes that data from the browser.
- ↩️ **Every capture confirms, with Undo** — "Saved −₹120 · Dining" with one-tap Undo, and the new row flashes into view; anything the AI can't place stays in the field instead of vanishing.
- 📈 **Weekly AI digests** — a browsable history of auto-generated summaries of your week.
- 🏦 **Bank-transaction auto-import** — forward your bank's alert emails and they land as categorized entries on the right card or account, hands-free.
- 📊 **Spending trends** — a dedicated analytics view: spend / income / net over time, top movers, and per-category small multiples.
- 🧩 **Split transactions** — allocate one payment across several categories, so budgets and analytics stay accurate — at capture time or later, on an entry you've already saved.
- 👥 **Shared expenses** — pay the rent or dinner in full, say who owes what, and spend only counts *your* share; repayments settle the debt and are never income.
- 📲 **Installable PWA** — add to home screen; push notifications for budget alerts and follow-ups.
- 🚀 **One-click deploy** — the *Deploy to Cloudflare* button stands up your own isolated instance (database, storage, and schema migrations) on the free tier in a single click.

## Features

### The four domains
| Domain | What it captures |
|---|---|
| 💸 **Money** | Expenses & income, multi-currency with daily FX, per-category **budgets** with progress bars and 80% / 100% push alerts. |
| ✅ **Tasks** | To-dos with due dates, recurring tasks, projects, tags, and sub-tasks. |
| 📚 **Learning** | What you learned each day — a searchable running log. |
| 📝 **Notes** | Voice quick-capture: verbatim body, AI-generated title & tags, free-text search. |

Plus two non-finance domains that round out daily self-tracking: 🔥 **Habits & streaks** (check off daily or weekday-scheduled habits and build streaks) and 📖 **Journal** (a daily free-text entry with an optional mood) — each on a page of its own.

### Money, in depth
- **Accounts & net worth.** Track balances across accounts (assets and liabilities); Lifeloom derives your **net worth** and reconstructs how it's moved over time.
- **Default account.** Star one account in Settings → Accounts and every entry you add by hand, voice, or receipt starts on it — change it in the chip when it's a different card.
- **Cash-flow forecast.** Upcoming recurring income and bills projected forward, with a month-end net estimate on Money home.
- **Bill reminders.** A push notification before a recurring bill falls due.
- **Savings goals.** Target amounts — linked to an account or tracked manually — with progress bars on Money home.
- **Transfers.** Move money between your own accounts (Bank → Savings, or paying down a card) without it distorting your spend/income totals.
- **Recurring transfers.** Schedule those moves — a monthly card payment or savings sweep that posts itself.
- **Split transactions.** Allocate one payment across several categories; each part flows into budgets and analytics as a normal entry. Split works on a new capture or on an entry you've already saved (open it, then *Split*): the saved entry becomes the first part and keeps its receipt and history.
- **Shared expenses.** Share an entry with named people ("rent 20000 split with Arun"); spend, budgets, analytics and the digest count your share while balances keep the full payment. Settings → People shows who owes you; "Arun paid me 10000" or *Mark paid* tops up an account without recording income.
- **Cards & debts.** A per-card view: what's owed now, this month's spend charged to it, and the last payment made.
- **Card bill payments.** Mark a bank payment as paying a card's bill (from Needs you, or the entry's menu): it lowers what the card owes and never counts as spending, so the card's purchases count once.
- **Loans and card instalment plans.** An account can be a loan, and a recurring rule (or an entry's *EMI on…*) pays it down. Cards & debts shows each loan's payments left, when it ends and what's left to pay. *Add an instalment plan* on a card creates its monthly EMI rule, and the card lists its active plans.
- **Credit limits.** Give a card its limit, or let two cards from one bank share one. Cards & debts shows what's available after what the cards owe and what instalment plans hold, and warns when a card is over its limit.
- **Recurring rules with an account and an end.** A rule's entries land on the account it names, and it can end after N payments or on a date; Settings → Recurring edits each rule and lists the ended ones.
- **One entry per payment.** A bank alert and a recurring rule's entry for the same payment (same amount and direction, within 3 days, on a matching account) become one entry, whichever arrives second. Account forms ask for today's figure: the balance today, what a card owes today, or what's left to pay on a loan.
- **Salary reminder.** An opt-in monthly nudge on the last working day to log income that arrives with no email trail.
- **Payday months.** If your salary arrives on the last working day of the month, turn on *Start each month on payday* (Settings → Preferences → Money month). "This month" then runs from one payday to the next on Money home, in budgets and budget alerts, card spend, the money list, analytics and answers like "how much did I spend this month?". If a salary (income in a category with "Salary" in its name) is logged up to 7 days early, say before a holiday, the month starts on that day. Nothing is rewritten, so switching it off regroups your history straight back into calendar months.
- **Manual exchange rates.** Money is multi-currency with daily ECB FX; for any currency the ECB feed doesn't list, set your own `1 EUR = N` rate so those amounts still convert into your primary currency.

### Intelligence
- **Router → domain agents.** A small model classifies your input into one of ~10 intents; a per-domain agent extracts structured fields.
- **Query agents ("ask your data").** Questions become a *plan* the client executes locally over your own data — the AI never sees your entries, only the shape of the question. Supports totals, breakdowns, period-over-period deltas, and time series for money, plus lookups for tasks, learning, and notes.
- **Voice answers.** Voice question → transcription → route → plan → answer card, with a concise spoken summary read back to you.
- **Conversational assistant.** A persistent chat thread over your data at `/assistant` — follow-ups keep context, work by voice or text, and answers are read back for a hands-free loop. Same privacy model as the query agents: the model sees the question, never your entries.
- **Insights.** Weekly digests generated on a schedule and browsable at `/insights`, with on-demand refresh for the current week.

### Capture & auto-import
- **Manual add** on any tab, with back-dating for money entries.
- **Confirm, then undo.** Every save says what it did and offers Undo; the confirmation chip lets you fix amount, category, description and account before saving, and *Share with…* or *Split* from the same chip.
- **Needs you first.** Imported entries that still need a category or an account wait at the top of Money home, with *Set category* or *Which account?* right there in the row.
- **Categorize-on-ingest.** Auto-imported transactions arrive with a one-tap category picker and a push notification.
- **Email auto-ingest.** A Gmail filter + a tiny Google Apps Script forwards bank alerts to your instance — the only truly hands-off path on iOS.
- **Auto-detect the account.** An imported alert is tagged to the right account from the card or account number it mentions — name an account with its last 4 digits (*"Rewards Card 7392"*) and it just works, or add extra numbers/keywords as hints (e.g. a bank account's debit-card digits). Only a real card/account reference counts (`ending 7392`, `A/c XX4821`, `**6604`), never an amount or a UPI ref, and an ambiguous alert is left for you rather than guessed.
- **New cards in one tap.** An alert from a card Lifeloom doesn't know yet shows **"•1188 — which account?"** — pick the account once and Lifeloom remembers the number, tags that card's other past alerts, and handles every future one automatically.
- **Backfill past alerts.** Settings → Accounts → *Past alerts* tags earlier imported entries that now match an account (it never overwrites an account you chose). Balances count every tagged entry, so if your opening balance already reflects that history, skip it.
- **SMS auto-ingest (iOS).** For the alerts your bank sends by text instead of email, an Apple Shortcut forwards them to your instance (Settings → Auto-import from SMS).

### Organize & analyze
- **Category management.** Rename, set icons, archive/restore, and **merge duplicates** (reassigning their entries) in Settings → Categories.
- **Filter, sort & timestamps.** Every list filters and sorts (money by category / source / direction / date range, or by amount); every entry shows when it's from.
- **Analytics** (`/analytics`). Spend trend, income vs spend + net, top movers, per-category small multiples, **net worth over time**, and **unusual-spending** detection — inline SVG on a colorblind-validated palette.
- **Global search.** The search icon in the header searches all four domains at once and jumps to — and flashes — the matching row.
- **Backup & restore.** Export your full history (plus money as CSV) and re-import it into any instance — a non-destructive, on-device merge.
- **Money home.** One screen for the month: what you've spent, what needs you, where it went, what's coming up, accounts and goals, plus a Getting Started checklist that guides a fresh instance through setup and hides itself once you're rolling.

## Design

Lifeloom uses a light, calm look we call the **"quiet ledger"**. It's set in Schibsted Grotesk on an off-white ground with green-black ink. Sections are ruled lists rather than boxed cards. Each screen gets at most one green summary panel for its headline number, and only things waiting on you sit on a raised white row. Orange marks only what needs attention (overdue, due soon, open counts), blue marks money coming in, and spend is plain ink, never red. Categories and accounts show a letter square instead of an emoji. On a phone the sections sit in a dark floating tab dock with the capture field fixed above it. Every control is a shadcn/ui component, and every inner page shares one page shell.

## How it works

<p align="center"><img src="docs/architecture/system-overview.svg" alt="Architecture: your devices keep data in Dexie (IndexedDB) and sync an op-log with a Cloudflare Worker in your own Cloudflare account, which stores it in D1 and receipts in R2 and runs five cron triggers. The only outside services are Groq (text only), Resend for the sign-in email, your bank's forwarded alerts, and the web push service." width="100%" /></p>

**Capture, ask and import.** Every line you type or say goes through the same router; questions come back as a plan that runs on your device, and bank alerts arrive on their own.

<p align="center"><img src="docs/architecture/capture-flow.svg" alt="Three paths. Capture: text or voice, then the Groq router, a domain agent, the confirmation chip, an op saved to Dexie, and background sync to D1. Ask: the router hands the question to a query agent that returns a plan, which runs over Dexie and shows an answer card; the model never sees your entries. Import: a forwarded bank alert goes to /api/ingest, is parsed, matched to an account, written to the op-log, and waits under Needs you if a category or account is missing." width="100%" /></p>

**Sync.** Two devices can edit offline and still agree, because each field takes the value with the highest clock.

<p align="center"><img src="docs/architecture/sync-oplog.svg" alt="Sync: a phone writes category Food at hlc 12 while offline and a laptop writes category Dining at hlc 15. Both push and pull through /api/sync in bounded batches, applied in HLC order. The server appends every op to the op_log, the source of truth, and materializeRow builds the projection where Dining wins because hlc 15 beats 12, while an amount edit at hlc 16 on a different field also survives." width="100%" /></p>

- **Local-first storage.** The UI reads and writes **Dexie** (IndexedDB) directly, so it's instant and fully functional offline.
- **Sync = an op-log with per-field HLC last-writer-wins.** Every change is an append-only operation stamped with a hybrid logical clock. Sync is incremental (bounded per request), so it scales as history grows and converges deterministically across devices — no "who won?" ambiguity.
- **The op-log is the source of truth.** Server tables are projections materialized from the log; they can be rebuilt at any time.
- **AI stays privacy-preserving for queries.** Query agents return a *plan*, not an answer — your entries never leave the device to be "read" by the model.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | **Next.js 16** (App Router) · **React 19** · **Tailwind CSS 4** |
| Client data | **Dexie** (IndexedDB) · offline-first |
| Server data | **Cloudflare D1** (SQLite) + **R2** (files) via **Kysely** |
| Runtime | **OpenNext** on **Cloudflare Workers** · **Serwist** service worker |
| Auth | **Better Auth** — magic link + passkeys (WebAuthn) |
| AI | **Groq** (`gpt-oss`) for the router, domain agents, and Whisper transcription |
| UI | **shadcn/ui** on Base UI · Schibsted Grotesk · lucide icons · light "quiet ledger" look (ruled lists, one green summary panel per screen) |
| Tests | **Vitest** · `fake-indexeddb` · `fast-check` |

## Getting started

Lifeloom is **single-user by design** — you deploy your **own** copy (your data, your API keys, your free-tier quota, fully isolated). Everything you need has a free tier.

**Step 1 — get your own copy.** Click **[Use this template](https://github.com/sheikahamed17/lifeloom/generate)** at the top of the repo to create an independent copy of Lifeloom under your own GitHub account.

**Step 2 — stand it up.** From your copy, use either the one-click deploy or the manual path below. *(In a hurry? The one-click **Deploy to Cloudflare** button also creates the copy for you as it deploys, so you can skip Step 1.)*

### One-click deploy (recommended)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sheikahamed17/lifeloom)

The button creates a copy of this repo in your GitHub, provisions a **fresh, isolated D1 database and R2 bucket** in your own Cloudflare account, prompts you for the secrets below, **runs the database migrations, and deploys** — then wires up automatic redeploys on every push. You'll be asked for:

- **`GROQ_API_KEY`** — free at [console.groq.com](https://console.groq.com) (voice + natural-language capture, insights)
- **`RESEND_API_KEY`** — free at [resend.com](https://resend.com) (sends your magic-link sign-in email)
- **`BETTER_AUTH_SECRET`** and **`CRON_SECRET`** — any long random strings (`openssl rand -hex 32`)
- **`BETTER_AUTH_URL`** — your instance URL; you can set a placeholder now and fix it after the first deploy prints the real one
- **`VAPID_PUBLIC_KEY`** / **`VAPID_PRIVATE_KEY`** — optional, push only (`node scripts/generate-vapid-keys.mjs`); **`VAPID_SUBJECT`** — optional, the contact push services see (`mailto:you@example.com`; defaults to your instance URL)
- **`OWNER_EMAIL`** — optional but recommended: your own email. Only it can ever get a sign-in link or an account, so nobody can claim your instance before you sign in

Then sign in with your **Resend-account email** (the free sandbox sender only mails you) — no custom domain needed.

> **Push notifications** (budget alerts, bill/salary reminders) also need `NEXT_PUBLIC_VAPID_PUBLIC_KEY` — the **same value** as `VAPID_PUBLIC_KEY` — set as a **build variable** in Workers Builds (your Worker → Settings → Build → *Variables and secrets*), because it's inlined into the app at build time. Everything else works without it.

### Manual setup (advanced)

Prefer to run every step yourself, or have Claude Code do it interactively?

- **A · Let Claude Code do it.** Open this repo in [Claude Code](https://claude.com/claude-code) and ask it to *"set up this project for me."* It reads [`CLAUDE.md`](./CLAUDE.md) — the project's instructions for AI agents — and walks you through creating your Cloudflare / Groq / Resend resources, applying migrations, setting secrets, and deploying.
- **B · Do it by hand.** Follow **[SELF-HOSTING.md](./SELF-HOSTING.md)**: use this template → create D1 + R2 → apply migrations → set secrets → deploy. ~20 minutes.

### Install it

Once deployed, open your instance on your phone and **Add to Home Screen** to install the PWA, then add a passkey (Settings → Security) for Face ID / one-tap sign-in.

## Local development

```bash
pnpm install
pnpm dev          # http://localhost:3000  (magic-link prints to the console when email is unconfigured)
pnpm dev:demo     # same, in demo mode: local D1 migrated + seeded with sample data, no sign-in
pnpm test         # vitest
pnpm typecheck    # tsc --noEmit
pnpm lint         # eslint
pnpm cf:build     # Next + OpenNext build for Cloudflare
pnpm cf:preview   # build + run the Worker locally
```

> Requires **Node 22** and **pnpm**. See [SELF-HOSTING.md](./SELF-HOSTING.md) for the full deploy path.

## Project structure

```
src/
  app/            # Next App Router — routes, API handlers, pages (/app, /analytics, /insights, /settings/*)
  lib/            # sync engine, agents, ingest, auth/email, pure helpers (unit-tested)
  components/     # UI in feature folders: ui (shadcn), layout, capture, money, tasks, learning, notes, insights, charts, shared…
migrations/       # D1 schema, applied in order 0001 → 0039
scripts/          # icon generation, service-worker build, router eval, VAPID keygen
tests/            # vitest suites (agents, api routes, sync, lib)
docs/architecture/ # the three README diagrams (SVG, light and dark)
docs/superpowers/ # design specs and implementation plans
```

## Testing

```bash
pnpm test            # full suite
pnpm test:watch      # watch mode
pnpm test:coverage   # coverage report
pnpm eval:router     # opt-in router-accuracy eval against a labeled dataset
```

The suite covers the sync engine's convergence invariants, the agent/query pipelines, and the API routes. `tsc --noEmit` runs in CI because Vitest (esbuild) does **not** typecheck.

## Status & license

Lifeloom is an actively developed **personal project**, deployed to production and used daily. It ships behind a CI + Cloudflare deploy pipeline on every push to `main`; changes are recorded in the [changelog](./CHANGELOG.md) and cut as [tagged releases](https://github.com/sheikahamed17/lifeloom/releases) (semver from `v1.0.0`).

> **Formerly Pulse.** The project was called Pulse until November 2026. The dated design docs under `docs/superpowers/`, this repo's Cloudflare resource names (`pulse`, `pulse-receipts`, `pulse-demo`) and the production URL still carry the old name (the old GitHub URL redirects here); nothing about your data or sign-in changed.

**Found a security issue?** Please report it privately through the repo's [Security tab](https://github.com/sheikahamed17/lifeloom/security/advisories/new), not in a public issue. See [SECURITY.md](./SECURITY.md) for what's in scope and how the repo watches its own dependencies.

No formal open-source license is attached yet — if you'd like to reuse the code, please ask. You're welcome to self-host your own copy for personal use.
