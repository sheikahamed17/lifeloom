'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { isLockedPath, isPinSet, shouldRelock } from '@/lib/pin-lock'
import { LockScreen } from '@/components/layout/lock-screen'

// Mounted once in the root layout, so it covers every page (except sign-in and
// setup) and stays unlocked while the owner moves between pages.
export function LockGate({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  // Locked on cold start iff a PIN is configured on this device.
  const [locked, setLocked] = useState(() => (typeof window !== 'undefined' ? isPinSet() : false))
  const lastActive = useRef<number | null>(null)

  useEffect(() => {
    lastActive.current = Date.now()
    function onVisibility() {
      if (document.visibilityState === 'visible') {
        if (isPinSet() && shouldRelock(lastActive.current, Date.now())) setLocked(true)
      } else {
        lastActive.current = Date.now()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  if (locked && isLockedPath(pathname)) {
    return <LockScreen onUnlock={() => { lastActive.current = Date.now(); setLocked(false) }} />
  }
  return <>{children}</>
}
