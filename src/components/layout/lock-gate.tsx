'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { isLockedPath, isPinSet, shouldRelock } from '@/lib/pin-lock'
import { LockScreen } from '@/components/layout/lock-screen'

// The PIN lives in this device's localStorage. The server can't see it, so it
// renders "no PIN" and the browser switches to the lock screen while hydrating
// (useSyncExternalStore's server snapshot), with no hydration mismatch.
// Read once per page load: a PIN saved in Settings → Security during this visit
// doesn't lock the owner out on the spot; it applies from the next load, or
// after the app comes back from 5 minutes in the background.
let pinAtLoad: boolean | undefined
const noSubscribe = () => () => {}
const pinAtStart = () => (pinAtLoad ??= isPinSet())
const noPinOnServer = () => false

// Mounted once in the root layout, so it covers every page (except sign-in and
// setup) and stays unlocked while the owner moves between pages.
export function LockGate({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  // Locked on cold start iff a PIN is configured on this device.
  const pinSet = useSyncExternalStore(noSubscribe, pinAtStart, noPinOnServer)
  const [unlocked, setUnlocked] = useState(false)
  const [relocked, setRelocked] = useState(false)
  const lastActive = useRef<number | null>(null)

  useEffect(() => {
    lastActive.current = Date.now()
    function onVisibility() {
      if (document.visibilityState === 'visible') {
        if (isPinSet() && shouldRelock(lastActive.current, Date.now())) setRelocked(true)
      } else {
        lastActive.current = Date.now()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  if (((pinSet && !unlocked) || relocked) && isLockedPath(pathname)) {
    return <LockScreen onUnlock={() => { lastActive.current = Date.now(); setUnlocked(true); setRelocked(false) }} />
  }
  return <>{children}</>
}
