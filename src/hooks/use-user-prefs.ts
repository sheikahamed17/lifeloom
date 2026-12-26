'use client'

import { useCallback, useEffect, useState } from 'react'
import { readStoredPrefs, writeStoredPrefs, prefsAreDeviceOnly, markPrefsDeviceOnly } from '@/lib/prefs-store'

export type UserPrefs = {
  primary_currency: string
  tz: string
  fx_overrides: Record<string, number>
  salary_reminder: boolean
  /** Money months start on payday instead of the 1st (src/lib/money-period.ts). */
  payday_month: boolean
}

const DEFAULTS: UserPrefs = { primary_currency: 'INR', tz: 'Asia/Kolkata', fx_overrides: {}, salary_reminder: false, payday_month: false }

// Module-level cache so multiple component instances share state without
// thrashing the network. Re-fetched on app mount (one component's effect
// triggers the fetch; others read from cache once it lands).
let cached: UserPrefs | null = null
let inFlight: Promise<UserPrefs> | null = null
const listeners = new Set<(p: UserPrefs) => void>()

async function fetchPrefs(): Promise<UserPrefs> {
  if (cached) return cached
  if (inFlight) return inFlight
  // Demo visitor who changed a setting: their device's copy is the only one.
  const own = prefsAreDeviceOnly() ? readStoredPrefs() : null
  if (own) { cached = own; return own }
  inFlight = fetch('/api/user-prefs')
    .then(async r => {
      if (!r.ok) return readStoredPrefs() ?? DEFAULTS                  // 401 / 500 → last known, else defaults
      const body = await r.json() as UserPrefs
      cached = { primary_currency: body.primary_currency, tz: body.tz, fx_overrides: body.fx_overrides ?? {}, salary_reminder: body.salary_reminder ?? false, payday_month: body.payday_month ?? false }
      writeStoredPrefs(cached)
      for (const l of listeners) l(cached)
      return cached
    })
    // Offline: the last settings the server confirmed, so payday months and the zone hold.
    .catch(() => readStoredPrefs() ?? DEFAULTS)
    .finally(() => { inFlight = null })
  return inFlight
}

export function useUserPrefs() {
  const [prefs, setPrefs] = useState<UserPrefs | null>(cached)
  const [loading, setLoading] = useState(cached === null)

  useEffect(() => {
    let active = true
    if (!cached) {
      // Show the last known settings at once (read after mount, so hydration matches),
      // then the server's answer.
      const stored = readStoredPrefs()
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored) setPrefs(stored)
      fetchPrefs().then(p => {
        if (active) { setPrefs(p); setLoading(false) }
      })
    }
    const onChange = (p: UserPrefs) => { if (active) setPrefs(p) }
    listeners.add(onChange)
    return () => { active = false; listeners.delete(onChange) }
  }, [])

  const savePrefs = useCallback(async (next: UserPrefs) => {
    const res = await fetch('/api/user-prefs', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(next),
    })
    if (!res.ok) throw new Error(`user-prefs PUT ${res.status}`)
    const body = await res.json().catch(() => null) as { saved?: string } | null
    if (body?.saved === 'device') markPrefsDeviceOnly()
    cached = next
    writeStoredPrefs(next)
    for (const l of listeners) l(next)
  }, [])

  return { prefs: prefs ?? DEFAULTS, savePrefs, loading }
}

export function clearUserPrefsCacheForTests() {
  cached = null
  inFlight = null
  listeners.clear()
}
