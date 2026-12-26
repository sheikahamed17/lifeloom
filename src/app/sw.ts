import { defaultCache } from '@serwist/next/worker'
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { CacheFirst, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from 'serwist'
import type { RouteMatchCallbackOptions } from 'serwist'
import {
  OFFLINE_API_CACHE,
  SHELL_MAX_AGE_SECONDS,
  SHELL_PAGES_CACHE,
  SHELL_STATIC_CACHE,
  apiCachePolicy,
  shellCachePolicy,
} from '../lib/sw-routes'

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

const shellPolicy = ({ url, request, sameOrigin }: RouteMatchCallbackOptions) =>
  shellCachePolicy({ pathname: url.pathname, sameOrigin, mode: request.mode, rsc: request.headers.get('RSC') })

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  // The app's own API first (src/lib/sw-routes.ts says why): private responses
  // never reach a cache, so they can't be read after signing out.
  runtimeCaching: [
    {
      matcher: ({ url, sameOrigin }) => sameOrigin && apiCachePolicy(url.pathname) === 'offline-copy',
      handler: new NetworkFirst({
        cacheName: OFFLINE_API_CACHE,
        networkTimeoutSeconds: 10,
        plugins: [new ExpirationPlugin({ maxEntries: 16, maxAgeSeconds: 7 * 24 * 60 * 60 })],
      }),
    },
    {
      matcher: ({ url, sameOrigin }) => sameOrigin && apiCachePolicy(url.pathname) === 'network-only',
      handler: new NetworkOnly(),
    },
    // The app shell for 30 days, not defaultCache's 24 hours (sw-routes.ts says why).
    {
      matcher: opts => shellPolicy(opts) === 'static',
      handler: new CacheFirst({
        cacheName: SHELL_STATIC_CACHE,
        plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: SHELL_MAX_AGE_SECONDS, maxAgeFrom: 'last-used' })],
      }),
    },
    {
      matcher: opts => shellPolicy(opts) === 'page',
      handler: new NetworkFirst({
        cacheName: SHELL_PAGES_CACHE,
        networkTimeoutSeconds: 10,
        plugins: [new ExpirationPlugin({ maxEntries: 64, maxAgeSeconds: SHELL_MAX_AGE_SECONDS })],
      }),
    },
    ...defaultCache,
  ],
})

// Push event handler — fetch pending notifications and show them
self.addEventListener('push', (event: PushEvent) => {
  event.waitUntil(
    (async () => {
      try {
        // POST: fetching marks them read, so it isn't a GET (api/push/pending/route.ts).
        const res = await fetch('/api/push/pending', {
          method: 'POST',
          credentials: 'include',
        })
        if (!res.ok) throw new Error(`push/pending ${res.status}`)
        const data = await res.json() as { notifications: Array<{ id: string; title: string; body: string; url: string }> }
        const { notifications } = data

        if (notifications.length > 0) {
          // Show each notification
          await Promise.all(
            notifications.map(n =>
              self.registration.showNotification(n.title, {
                body: n.body,
                data: { url: n.url },
                icon: '/icons/icon-192.png',
              }),
            ),
          )
        } else {
          // iOS requirement: always show at least one notification
          await self.registration.showNotification('Lifeloom', {
            body: 'You have updates.',
            icon: '/icons/icon-192.png',
          })
        }
      } catch (err) {
        console.error('push handler error:', err)
        // Fallback: show a generic notification (iOS visible-notification rule)
        await self.registration.showNotification('Lifeloom', {
          body: 'You have updates.',
          icon: '/icons/icon-192.png',
        })
      }
    })(),
  )
})

// Notification click handler — close the notification and focus/open the app
self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const url = event.notification.data?.url ?? '/app'
      // Try to find and focus an existing window
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of clientList) {
        if (client.url === url && 'focus' in client) {
          return client.focus()
        }
      }
      // No existing window; open a new one
      if (self.clients.openWindow) {
        return self.clients.openWindow(url)
      }
    })(),
  )
})

serwist.addEventListeners()
