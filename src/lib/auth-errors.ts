/**
 * Better Auth refuses some actions (adding a passkey, listing sessions) unless
 * the sign-in is "fresh": made in the last day (`session.freshAge`, counted from
 * when the sign-in was created, not last used). Sign-ins here last a year, so on
 * any device signed in more than a day ago those actions fail with this error,
 * and the way through is a new sign-in link.
 */
export function needsFreshSignIn(err: { code?: string | null; status?: number | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false
  if (err.code === 'SESSION_NOT_FRESH') return true
  return err.status === 403 && /fresh/i.test(err.message ?? '')
}
