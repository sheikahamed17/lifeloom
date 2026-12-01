# Team rules

Lifeloom's own design rules and its deliberate exceptions. These outrank generic design rules (for example the Master UI/UX skill's slop list), except rules that protect accessibility and honesty, which nothing switches off. The look itself is described in [`DESIGN.md`](./DESIGN.md).

## Rules

Each rule is a Don't/Do pair. If it replaces a generic rule, its id is named.

| Id | Rule | Replaces | Since |
|---|---|---|---|
| T1 | Don't colour spend amounts red. Do show them in plain ink; red is only for deleting things. | — | 15 Nov 2026 |
| T2 | Don't box sections as cards or add shadows, gradients or nested cards to page content. Do draw ruled lists on the ground, with a raised white row only for things waiting on the user. | — | 15 Nov 2026 |
| T3 | Don't draw emoji, stored or otherwise. Do draw a monogram letter with `IconTile`. | — | 15 Nov 2026 |

## Accepted on purpose

These look like slop to generic rules but are deliberate here, so they are not flagged.

| What | Rule it would trip | Why | Since |
|---|---|---|---|
| The headline figure in the one green summary panel: 52 px on phone, 64 px on desktop | L22 (no text at 48 px or more) | It is the page's single headline number; only one panel per screen may carry it | 15 Nov 2026 |
| Proportional digits in columns and in figures that update in place | D16 (tabular digits) | Schibsted Grotesk's tabular figures widen "," and "." to a full digit; columns rely on right alignment instead | 15 Nov 2026 |
| Chart categories each get their own hue, derived from the category's name | L3 (one calm colour per series) | A category keeps the same colour on every chart and every screen, so it can be recognised at a glance; series colours never reuse those hues | 1 Dec 2026 |

## Rules learned

Added only after the owner agrees.

| Date | Screen | Rule |
|---|---|---|
