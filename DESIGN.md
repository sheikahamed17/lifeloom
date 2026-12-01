# Design: the "quiet ledger"

How Lifeloom looks and behaves on screen. Agents read this through `CLAUDE.md`; deliberate exceptions to generic design rules are in [`team-rules.md`](./team-rules.md). Every value below is taken from the code; the source is named in brackets.

## Character

Calm and plain, like a well-kept ledger: an off-white ground, green-black ink, ruled lists, and colour only where it means something. The one element only Lifeloom has is the green summary panel that carries a screen's headline number. (Look adopted 15 Nov 2026; `globals.css`, `shared/summary-panel.tsx`.)

## Colour (each with one job)

| Token | Value | Job |
|---|---|---|
| `--background` | `#F2F3EE` | page ground |
| `--foreground` | `#10261F` | ink: text and icons |
| `--card` | `#FFFFFF` | raised white surface: fields, and rows waiting on the user |
| `--popover` | `#F8F9F5` | menus, dialogs, sheets |
| `--primary` | `#10261F` | filled buttons (ink on ground) |
| `--muted-foreground` | `#54605A` | secondary text |
| `--border` | `#E1E4DB` | hairline between rows |
| `--warning` | `#B93C0A` | attention only: overdue, due soon, open counts; never decorative |
| `--income` | `#1D5E8C` | money coming in |
| `--destructive` | `#9B2C1F` | delete actions only |
| `--panel` | `#10261F` | the one green summary panel per screen, and the phone dock |
| `--panel-highlight` | `#F4A261` | attention colour on the panel and dock |

(All from `:root` in `src/app/globals.css`.)

**Rules:**
- **Spend amounts are plain ink, never red.** Red (`--destructive`) is for deleting things.
- **One attention colour.** `text-warning` marks only what needs the user. Blue `text-income` marks money coming in.
- **Charts:** a category's colour follows the category (a hash of its name), never its rank; series colours never reuse the categorical hues; never a dual axis. (`CLAUDE.md` § Charts.)

## Type

- **Family:** Schibsted Grotesk, from `@fontsource-variable/schibsted-grotesk`, set as `--font-sans` in `globals.css`.
- **Sizes in use:**
  - body 15 px;
  - secondary 13 px;
  - section headings 19–22 px;
  - page title 28 px on phone and 34 px on desktop (`layout/page-shell.tsx`);
  - the headline figure 52 px on phone and 64 px on desktop (`shared/summary-panel.tsx`).
- **Weights:** headings semibold or bold; body regular or medium.
- **Figures:** proportional. **Never tabular figures:** this font's `tnum` widens "," and "." to a full digit ("23 , 438"), so the `tabular-nums` utility is neutralised in `globals.css`. **Never a monospace font** for figures. Columns of numbers rely on right alignment instead.
- **Headings:** letter-spacing −0.02em (`globals.css`).

## Space, shape and depth

- **Sections:** `gap-8`, and `lg:gap-10` on desktop (`app/app/page.tsx`).
- **Rows:** 52 to 60 px tall.
- **Radius:** `--radius` 0.75 rem, with the shadcn scale derived from it.
- **Depth:**
  - **Sections are ruled lists on the ground, not boxes.** `Card` is a flat section, and rows are separated by `border-b border-border`.
  - **Never** shadows, gradients or a card inside a card in page content.
  - **Raised white surfaces only for things waiting on the user** (`shared/attention-row.tsx`).
  - **Shadow only on the floating `glass` surface** (menus, popovers): one 1–2 px shadow.

## Components

- **Library:** shadcn/ui. Every control comes from `src/components/ui/`, and ESLint bans raw `<button>`, `<input>`, `<select>`, `<table>` and the like.
- **Summary panel:** at most **one** green `SummaryPanel` (`shared/summary-panel.tsx`) per screen, and only where the page has a headline number.
- **Icons:** lucide at stroke width 1.75 (`globals.css`). `IconTile` (`shared/icon-tile.tsx`) draws a monogram letter. **Emoji are not drawn anywhere**; stored icons stay in the data.
- **Filters that narrow a single list** (Open/Done/All, Week/Month, tags): a `ToggleGroup` styled with `QUIET_TOGGLE` (`shared/quiet-toggle.ts`), not tabs.
- **Section switching:** ONE shadcn `<Tabs>` root with real `<TabsContent>` panels (`app/app/page.tsx`). `layout/tab-bar.tsx` renders only the list.

## Motion

- **Feedback only.** The one keyframe is `pulse-flash`, a focus flash on an item the user just jumped to. Under `prefers-reduced-motion` it becomes a static outline (`globals.css`).

## Layout

- **Phone:**
  - the sections sit in a dark floating tab dock;
  - the capture field is fixed above the dock;
  - toasts are offset to clear both (`ui/sonner.tsx`).
- **Desktop:** content up to 1200 px wide, two columns from `lg` (`app/app/page.tsx`).
- **Both screens are first-class:** phone and desktop each get a deliberate layout, not one stretched to fit the other.
