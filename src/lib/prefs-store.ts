/**
 * The last settings the server confirmed, kept on the device so the first screen after
 * a cold start (or offline) uses them instead of the defaults. Above all, payday months:
 * without this, the Money home figure would first show the calendar month and then jump.
 * The key starts with "pulse", so sign-out (src/lib/sign-out.ts) removes it.
 */

export type StoredPrefs = {
  primary_currency: string
  tz: string
  fx_overrides: Record<string, number>
  salary_reminder: boolean
  payday_month: boolean
}

export const PREFS_KEY = 'pulse.userPrefs'
/**
 * Set when the server answered a save with "saved: device" (the public demo, where
 * settings aren't stored for the shared user): from then on this device's own copy
 * wins over the server's. Starts with "pulse", so sign-out removes it too.
 */
export const PREFS_DEVICE_ONLY_KEY = 'pulse.userPrefsDeviceOnly'

type Store = Pick<Storage, 'getItem' | 'setItem'>

function storage(): Store | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

/** A stored value back into settings, or null if it isn't one we wrote. */
export function parseStoredPrefs(raw: string | null): StoredPrefs | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    if (typeof o.primary_currency !== 'string' || typeof o.tz !== 'string') return null
    const fx: Record<string, number> = {}
    if (o.fx_overrides && typeof o.fx_overrides === 'object') {
      for (const [k, v] of Object.entries(o.fx_overrides as Record<string, unknown>)) {
        if (typeof v === 'number' && isFinite(v) && v > 0) fx[k] = v
      }
    }
    return {
      primary_currency: o.primary_currency,
      tz: o.tz,
      fx_overrides: fx,
      salary_reminder: o.salary_reminder === true,
      payday_month: o.payday_month === true,
    }
  } catch {
    return null
  }
}

export function readStoredPrefs(store: Store | null = storage()): StoredPrefs | null {
  try { return parseStoredPrefs(store?.getItem(PREFS_KEY) ?? null) } catch { return null }
}

export function prefsAreDeviceOnly(store: Store | null = storage()): boolean {
  try { return store?.getItem(PREFS_DEVICE_ONLY_KEY) === '1' } catch { return false }
}

export function markPrefsDeviceOnly(store: Store | null = storage()): void {
  try { store?.setItem(PREFS_DEVICE_ONLY_KEY, '1') } catch { /* blocked: the change lasts until reload */ }
}

export function writeStoredPrefs(prefs: StoredPrefs, store: Store | null = storage()): void {
  try { store?.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* full or blocked: the server copy still holds */ }
}
