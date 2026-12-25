import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import { ServiceWorkerRegistrar } from '@/components/providers/service-worker-registrar'
import { DemoBanner } from '@/components/layout/demo-banner'
import { LockGate } from '@/components/layout/lock-gate'
import { BackgroundSync } from '@/components/providers/background-sync'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import './globals.css'

export const metadata: Metadata = {
  // Each route's layout.tsx names its page; /app keeps the plain name.
  title: { default: 'Lifeloom', template: '%s · Lifeloom' },
  description: 'Your money, tasks, notes and learning in one private, local-first app',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Lifeloom', statusBarStyle: 'default' },
}

export const viewport: Viewport = {
  themeColor: '#F2F3EE',
  // Allow pinch-zoom: never disable user scaling (WCAG 1.4.4) — it also lets the
  // user shrink the view if the app feels too large on their device. Mobile inputs
  // are 16px (text-base), so re-enabling zoom does NOT reintroduce iOS's
  // focus-zoom-on-input. No maximumScale / userScalable:false.
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render per request, so Next.js can put this request's CSP nonce on its
  // scripts (src/lib/csp.ts). A page built ahead of time has no nonce to carry.
  await connection()
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen overflow-x-clip bg-background text-foreground antialiased">
        <ServiceWorkerRegistrar />
        <BackgroundSync />
        <TooltipProvider>
          <DemoBanner />
          <LockGate>{children}</LockGate>
        </TooltipProvider>
        <Toaster />
      </body>
    </html>
  )
}
