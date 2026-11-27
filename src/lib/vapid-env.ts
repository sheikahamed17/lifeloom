export type VapidEnv = {
  VAPID_PRIVATE_KEY?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_SUBJECT?: string    // optional contact for push services: mailto:… or https://…
  BETTER_AUTH_URL?: string  // the instance URL, the subject when VAPID_SUBJECT isn't set
}

/** The push settings out of the Worker env (the routes type their env narrowly; the real one has every var). */
export function vapidEnv(env: VapidEnv): VapidEnv {
  return {
    VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
    VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
    VAPID_SUBJECT: env.VAPID_SUBJECT,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL,
  }
}
