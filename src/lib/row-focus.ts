/**
 * Keeping keyboard focus in a list when a row goes away.
 *
 * Deleting or completing a row removes it (or moves it to another section) a moment
 * later, when the local database answers, and focus falls back to <body>: a keyboard
 * or screen-reader user is thrown to the top of the page. `keepRowFocus` is called
 * just before such an action; once the row has gone it puts focus on the same
 * control in the row that took its place (the next one, else the one before), or
 * on the same row again if it only moved.
 *
 * Rows are the elements with id `pulse-row-<id>`; the controls inside them carry
 * `data-row-focus="menu"` (the ⋯ menu) or `data-row-focus="check"` (a checkbox).
 */

export const ROW_ID_PREFIX = 'pulse-row-'
export type RowControl = 'menu' | 'check'

/** The ids to try after `id` goes, nearest first: every later row, then every earlier one. */
export function focusOrder(ids: string[], id: string): string[] {
  const i = ids.indexOf(id)
  if (i < 0) return []
  return [...ids.slice(i + 1), ...ids.slice(0, i).reverse()]
}

const WAIT_MS = 2000

export function keepRowFocus(id: string, control: RowControl): void {
  if (typeof document === 'undefined') return
  const row = document.getElementById(ROW_ID_PREFIX + id)
  if (!row) return
  // Only rows in the same tab panel (or page) are candidates; hidden panels stay out.
  const scope: Element | Document = row.closest('[role="tabpanel"]') ?? document
  const ids = Array.from(scope.querySelectorAll<HTMLElement>(`[id^="${ROW_ID_PREFIX}"]`))
    .map(el => el.id.slice(ROW_ID_PREFIX.length))
  const order = [id, ...focusOrder(ids, id)]
  const started = Date.now()

  const tick = () => {
    if (row.isConnected) {
      if (Date.now() - started < WAIT_MS) requestAnimationFrame(tick)
      return
    }
    // The user (or a dialog) has already put focus somewhere: leave it there.
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    for (const candidate of order) {
      const el = document.getElementById(ROW_ID_PREFIX + candidate)
        ?.querySelector<HTMLElement>(`[data-row-focus="${control}"]`)
      if (el && el.getClientRects().length > 0) {
        el.focus()
        return
      }
    }
  }
  requestAnimationFrame(tick)
}

/** Focus the given control of a row now, if it is on screen. Returns whether it did. */
export function focusRow(id: string, control: RowControl): boolean {
  if (typeof document === 'undefined') return false
  const el = document.getElementById(ROW_ID_PREFIX + id)?.querySelector<HTMLElement>(`[data-row-focus="${control}"]`)
  if (!el || el.getClientRects().length === 0) return false
  el.focus()
  return true
}
