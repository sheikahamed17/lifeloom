# Payday months

**Date:** 1 Dec 2026 · **Status:** built (branch `feat/payday-month`)

## Problem

The owner's salary arrives on the last working day of the month: 30 Oct (31 Oct was a Saturday), 30 Nov, 31 Dec. Every "this month" figure ran from the 1st, so the salary counted in the month before the one it pays for. Each month showed too little income, and spending that started on payday landed in the old month.

## Decision

An opt-in setting, **Start each month on payday** (Settings > Preferences > Money month). It is off by default, so self-hosters and the demo are unchanged.

When it is on, month *M* covers the local days from `start(M)` up to, but not including, `start(M+1)`:

- `start(M)` is the last working day (Mon–Fri) of month *M−1*. This reuses `lastWorkingDayOfMonth` from the salary reminder, so the reminder and the month agree. Public holidays are not modelled.
- **Salary matching:** if a salary entry was logged in the 7 days before that day, the month starts on the earliest such entry instead. This covers a salary paid early before a holiday. A salary entry is income that isn't a repayment, in a category whose name contains "salary" (any case, archived categories included). A late salary needs nothing special, because it already falls in the new month.
- The month is named after the month it mostly covers. The 30 Nov–30 Dec span is "December", and the panel reads "December from 30 Nov, day 2 of 31". Months are 28 to 34 days long.

Nothing is stored except the flag (`user_prefs.payday_month`, migration 0034). Months are worked out on read, so turning the setting on or off regroups all history at once.

## Where it applies

One pure module, `src/lib/money-period.ts`: `makePeriodCalendar`, `salaryDays`, `dayStartIso`, `periodBoundsIso`, `lastPeriods`, `paydayPeriodFor`. On the client it is reached through `useMoneyMonths(userId)`.

| Surface | Change |
|---|---|
| Money home panel and day bars (`month-panel`, `day-strip`) | The month's days, labels and totals |
| "Spending by category" Month view (`money-card`) | Money-month bounds, and the money month before for the comparison |
| Budgets (`budget-exec` via `periodOf`, budget section, overview, budget-alert cron) | Spend counted per money month; alert ids keyed by the money month |
| Card "This month" (`card-summary` via `periodOf`) | Per money month |
| Money list "This month / Last month" filter | Money-month bounds |
| Upcoming widget's month-end forecast | Money-month bounds |
| Analytics month buckets, net-worth series, anomalies | `lastPeriods`; weeks unchanged |
| Answers to "this month" / "last month" (query card, assistant `find_money` and `budget_status`) | A calendar month from the model maps to the payday month of that name (`paydayPeriodFor`); "vs last month" compares with the payday month before; any other range is used as given |

**Side fixes:**
- Analytics months, the money filter, the category breakdown and the forecast used UTC month bounds. They now use the owner's time zone in both modes, as the panel and budgets already did. For an owner in India, an entry made between midnight and 05:30 on the 1st now counts in the new month. Analytics weeks still start at Monday 00:00 UTC.
- **Settings survive a cold start and offline.** The last settings the server confirmed are kept in `localStorage` (`pulse.userPrefs`, `src/lib/prefs-store.ts`) and shown at once, then replaced by the server's answer. Before this, the first screen used the defaults until the request returned, and offline it stayed on the defaults, so payday months would have switched off. Sign-out clears the key with the other `pulse` keys.

**Known limits:**
- Only exact calendar-month ranges from the model are mapped. "This month so far", with `to` set to now, stays a calendar range, because it can't be told apart from "the first week of November".
- Each component on Money home runs its own live query over entries and categories when payday months are on (one per component, as the panel already does).
- The money list's "When" select works out its selected option from the dates. If the month's start moves (a salary logged early) while the filter is on, it shows "All time" but keeps the old range until it is chosen again.

**Demo:** each reset turns payday months on in the demo's settings (undoing visitors' changes) and dates the sample salary at 10:00 IST on the current month's payday (`demoSalaryAt` in `src/lib/demo-seed.ts`), so Money home opens on "December from 30 Nov" with the salary under Earned.

**Not changed:**
- weekly digests;
- the salary reminder;
- the day-bucketed series inside query answers;
- credit-card statement cycles, which are a separate concept and still not modelled.

## Tests

- `tests/lib/money-period.test.ts`:
  - the owner's dates;
  - year rollover and February;
  - salary matching in, out of and at the edges of the window;
  - local midnight in IST and across DST;
  - mapping calendar months.
- Payday cases added to the existing tests for:
  - the prefs route;
  - the budgets cron (with a fixed clock);
  - budget progress;
  - the card summary;
  - assistant plans.
