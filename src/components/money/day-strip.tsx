import { cn } from '@/lib/utils'

type Props = {
  /** Spend per day of the money month, in primary-currency minor units. Index 0 is its first day. */
  days: number[]
  /** Today's position in the month, 1-based. */
  today: number
  /** Each day's date, "30 Nov", "1 Dec"…, one per entry of `days`. */
  labels: string[]
  /** Formats a minor-unit amount for the hover title. */
  format: (minor: number) => string
}

/**
 * The month at a glance inside the green summary panel: one thin bar per day, height in
 * proportion to that day's spend. Past days are light, today is highlighted, days still to
 * come are stubs. Single series, so no legend; each bar's title is the hover layer, and
 * a screen-reader-only list gives every day's amount to those who can't hover.
 */
export function DayStrip({ days, today, labels, format }: Props) {
  const last = days.length
  const max = Math.max(1, ...days)
  let peak = 0
  for (let i = 0; i < Math.min(today, last); i++) if (days[i] > (days[peak] ?? 0)) peak = i
  const hasSpend = (days[peak] ?? 0) > 0
  const label = hasSpend
    ? `Spending by day this month. Largest day is ${labels[peak]}. Today is ${labels[today - 1]}.`
    : `No spending yet this month. Today is ${labels[today - 1]}.`
  const mark = 'font-semibold text-panel-highlight'

  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={label} className="flex h-14 items-end gap-[3px] lg:h-24 lg:gap-1">
        {days.map((amount, i) => {
          const day = i + 1
          if (day > today) return <div key={day} className="h-0.5 flex-1 bg-panel-border" />
          return (
            <div
              key={day}
              title={`${labels[i]}: ${format(amount)}`}
              className={cn('min-h-0.5 flex-1 rounded-t-[3px] lg:rounded-t', day === today ? 'bg-panel-highlight' : 'bg-panel-foreground')}
              style={{ height: `${amount > 0 ? Math.max(4, (amount / max) * 100) : 0}%` }}
            />
          )
        })}
      </div>
      <ul className="sr-only" aria-label="Spend by day">
        {days.slice(0, Math.min(today, last)).map((amount, i) => (
          <li key={i}>{labels[i]}: {format(amount)}</li>
        ))}
      </ul>
      <div className="flex justify-between text-xs text-panel-muted" aria-hidden>
        <span className={today === 1 ? mark : undefined}>{today === 1 ? 'Today' : labels[0]}</span>
        {today > 1 && today < last && <span className={mark}>Today</span>}
        <span className={today === last ? mark : undefined}>{today === last ? 'Today' : labels[last - 1]}</span>
      </div>
    </div>
  )
}
