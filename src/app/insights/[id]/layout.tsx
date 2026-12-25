import type { Metadata } from 'next'

// This page's own tab title (the root layout's template adds " · Lifeloom").
export const metadata: Metadata = { title: 'Week in review' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
