'use client'

import { createContext, useContext, useEffect, useMemo } from 'react'
import { toast } from 'sonner'

/**
 * App toasts, shown by sonner (the single `<Toaster />` lives in the root layout,
 * above the phone dock). `push(label, undo)` shows "label · Undo"; `push(label)`
 * shows a plain notice. Every save and every delete reports here, so no action
 * ends in silence. Sonner owns the aria-live region and swipe-to-dismiss.
 *
 * A plain notice goes after a few seconds. An Undo is not timed: a keyboard or
 * screen-reader user may need longer than any timer to reach it (Alt+T, or Tab to
 * the end of the page). It stays until it is closed, until the next Undo takes its
 * one slot, or until a tap or click anywhere outside the toasts, which is the
 * pointer user moving on.
 */
type UndoApi = { push: (label: string, undo?: () => Promise<void>) => void }

const NOTICE_MS = 6000
const UNDO_ID = 'undo'
let undoShowing = false

function push(label: string, undo?: () => Promise<void>) {
  if (!undo) {
    toast(label, { duration: NOTICE_MS })
    return
  }
  undoShowing = true
  toast(label, {
    id: UNDO_ID,
    duration: Infinity,
    closeButton: true,
    onDismiss: () => { undoShowing = false },
    action: { label: 'Undo', onClick: () => { undo().catch(err => console.error('undo', err)) } },
  })
}

function dismissOnOutsidePress(e: PointerEvent) {
  if (!undoShowing) return
  if (e.target instanceof Element && e.target.closest('[data-sonner-toaster]')) return
  undoShowing = false
  toast.dismiss(UNDO_ID)
}

const UndoContext = createContext<UndoApi | null>(null)

export function useUndo(): UndoApi {
  const ctx = useContext(UndoContext)
  if (!ctx) throw new Error('useUndo must be used within UndoProvider')
  return ctx
}

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const value = useMemo(() => ({ push }), [])
  useEffect(() => {
    document.addEventListener('pointerdown', dismissOnOutsidePress, true)
    return () => document.removeEventListener('pointerdown', dismissOnOutsidePress, true)
  }, [])
  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>
}
