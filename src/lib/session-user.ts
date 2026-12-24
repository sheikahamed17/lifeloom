import { authClient } from '@/lib/auth-client'

// Local-first means the app works offline, but every page used to ask the
// server who is signed in before showing anything. Offline, that request
// rejects, so after a reload (or opening the installed app) every list was empty
// and captures did nothing. The last signed-in user is kept here and used when
// the server can't be reached; a real "not signed in" answer still sends the
// page to /login. The key starts with "pulse", so signing out removes it
// (src/lib/sign-out.ts).

export const SESSION_USER_KEY = 'pulse-session-user'

export type SessionUser = { id: string; email: string }
type SessionResult = { data: { user: SessionUser } | null }
type RawSession = { data?: { user?: { id: string; email: string } | null } | null; error?: { status?: number } | null }
type Store = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStore(): Store | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

function readCached(store: Store | null): SessionUser | null {
  try {
    const raw = store?.getItem(SESSION_USER_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<SessionUser>
    return typeof v.id === 'string' && v.id && typeof v.email === 'string' ? { id: v.id, email: v.email } : null
  } catch { return null }
}

/** True when the answer says the server couldn't be reached, not that nobody is signed in. */
function unreachable(res: RawSession): boolean {
  const status = res.error?.status
  return res.error != null && (status === undefined || status === 0 || status >= 500)
}

/**
 * Who is signed in, the same shape as `authClient.getSession()`. When the
 * server can't be reached, the last signed-in user on this device.
 */
export async function getSessionUser(
  deps: { fetchSession?: () => Promise<RawSession>; store?: Store | null } = {},
): Promise<SessionResult> {
  const fetchSession = deps.fetchSession ?? (() => authClient.getSession() as Promise<RawSession>)
  const store = deps.store !== undefined ? deps.store : defaultStore()
  const cachedResult = (): SessionResult => {
    const cached = readCached(store)
    return { data: cached ? { user: cached } : null }
  }
  let res: RawSession
  try {
    res = await fetchSession()
  } catch {
    return cachedResult()
  }
  const user = res.data?.user
  if (user) {
    const kept = { id: user.id, email: user.email }
    try { store?.setItem(SESSION_USER_KEY, JSON.stringify(kept)) } catch { /* storage full or off */ }
    return { data: { user: kept } }
  }
  if (unreachable(res)) return cachedResult()
  try { store?.removeItem(SESSION_USER_KEY) } catch { /* nothing kept */ }
  return { data: null }
}
