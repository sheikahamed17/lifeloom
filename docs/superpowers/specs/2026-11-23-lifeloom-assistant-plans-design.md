# Assistant plans: several steps in one sentence (stages 1, 2 + 3)

**Status:** approved by the owner 23 Nov 2026 ("Yes that's awesome") after a plain-language walkthrough.

## Problem

Capture handles one thing per sentence: log one entry, or answer one question. Most of the owner's money arrives by bank email, so the daily chore is clearing **Needs you** one entry at a time. There is no way to say *"file all the Swiggy orders under Food and tell me where I stand on the food budget"*.

## Idea

The model writes a short **plan**, a list of steps from a fixed catalogue, and the phone runs it over local Dexie data. It is the same principle as the existing query plans, extended to several steps and to batch changes.

- **The model never sees entries, ids or amounts.** It gets the sentence, category and account names, and the date. It names things; the client resolves names to ids.
- **Figures are filled in on the device.** A `say` step is a template (`{s1.summary}`), and its result never goes back to the model.
- **Changes need a preview and a confirm.** Every change is computed in a dry run first. The card lists the changes; nothing is written until **Do it**. One Undo reverts the whole batch.
- **No arbitrary code.** There are no loops, no expressions and no deletes in v1. Writes act only on the result of an earlier `find_money` step.

## Catalogue (v1)

| op | Input | Output fields for `say` |
|---|---|---|
| `find_money` | `where`: period, direction (`out` default / `in`), category, uncategorized, text_any (merchant or description contains), account, needs_review | count, total, merchants, summary |
| `total` | `of: $sN` (a find) | count, total, summary |
| `breakdown` | `of: $sN` | top, summary |
| `budget_status` | `category` (this month) | spent, budget, left, summary |
| `set_category` | `entries: $sN`, `category` | count, summary |
| `set_account` | `entries: $sN`, `account` | count, summary |
| `add_tag` | `entries: $sN`, `tag` | count, summary |
| `paid_for` (stage 3) | `entries: $sN`, `person`, `portion` (`all` default / `half`) | count, summary |
| `mark_repayment` (stage 3) | `entries: $sN` (a find with `direction: "in"`), `person` | count, summary |
| `owed` (stage 3) | `person` (omit for everyone) | total, summary |
| `create_task` (stage 3) | `title`, `due` (ISO UTC, optional) | count, summary |
| `create_note` (stage 3) | `body`, `title` (optional) | count, summary |
| `say` | `text` with `{sN.field}` | — |

**Limits:**
- At most 8 steps and 3 change steps.
- At most 200 changes in the whole plan; more is a blocking problem that asks you to narrow it down.
- **Do it** writes in chunks of 50 and syncs between them (the 1102 rule from `account-autotag.ts`). Each change is re-checked against the entry as it is now (`src/lib/plan-apply.ts`), so anything deleted or edited since the preview is skipped, and Undo reverts only entries that still hold what the plan set.
- Merchant words match whole words: "ola" doesn't match COCA COLA.
- Plans are only sent to clients that say they can run them (`supports: ['assistant_plan']`), so an older cached app version never opens one as a money chip.
- Repayments are never found: they aren't income or spending.
- Totals use the spend view (`withYourShare`), converted to the primary currency.

**Stage 3: people, tasks and notes.**
- `paid_for` creates one `expense_share` per found spend: the person owes all of it, or half (rounded down). It skips money in, spends that person already owes on, and anything already fully shared; the amount never exceeds what is left unshared. Later steps in the same plan see the new shares, so a total afterwards is your share only.
- `mark_repayment` sets `settles_person_id` on found money in (never on an entry that is already a repayment, and never on a bank credit that matches a repayment recorded by hand: `recordedTwin`, the same check Needs you uses to offer a merge, so one payment isn't counted twice). With no period named, both people steps look at the last 30 days. `owedByPerson` then nets it against that person's shares, oldest first.
- `owed` reads what one person, or everyone, owes you, in the primary currency. It also says when you hold someone's money.
- `create_task` and `create_note` add one task or note. They are previewed like any change and count toward the 3 change steps.
- Only active people can be named in a change; an unknown or archived name is a blocking problem ("Add them on the People page first"). The model sees people's names only.
- **Do it** writes entry updates first, then the new records. A share is re-checked before it is written (the person and the entry still exist, the entry is a spend and not a repayment, the person isn't on it yet, and the shares still fit). Undo deletes what the plan created, unless it has been edited since (a newer field HLC than its create op: a task ticked off, a note rewritten, a share marked paid).

## Flow

1. **Router:** a new intent `assistant_plan`, for a message that asks for more than one thing, or to change many existing entries at once. Single questions keep their fast `query_*` path.
2. **Plan agent:** `/api/agent` and `/api/voice` call a plan agent (`gpt-oss-120b`, JSON, validated by zod plus semantic checks: unique ids, references point back to earlier finds). An invalid plan is answered with "unplaced".
3. **Client** (`PlanAnswerCard`):
   - Loads a one-time snapshot from Dexie.
   - Runs `runPlan` (pure, in `src/lib/assistant-plan.ts`). Later steps see earlier changes.
   - Shows any problems, or a preview of the changes. Read-only plans just answer.
4. **Do it:** the card writes `money` update ops, pushes one undo that writes the old values back, syncs, and shows the reply.

## Out of scope (later stages)

- "Always do this" stored rules (needs a migration).
- Conditions.
- Speaking the reply for voice.

## Tests

- **`runPlan` and validation**, written test-first: finds and filters, spend-view totals, budget status after a change, change dedupe, limits, unknown names, the 200-entry cap, template filling.
- **Router evaluation cases** for the new intent, and for stage 3: an existing spend for someone and existing credits as repayments go to a plan, while a single reminder stays `log_task` and "<person> paid me N" stays `settle_share`.
- **Demo:** one canned phrase.
