import type { Metadata } from 'next'
import './globals.css'
import Providers from '@/contexts/Providers'
import AppShell from '@/components/AppShell'
import ErrorBoundary from '@/components/ErrorBoundary'
import RouteGuard from '@/components/RouteGuard'

export const metadata: Metadata = {
  title: 'Barkat',
  description: 'Housing society management dashboard',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, minHeight: '100vh' }}>
        <Providers>
          <ErrorBoundary>
            <RouteGuard>
              <AppShell>{children}</AppShell>
            </RouteGuard>
          </ErrorBoundary>
        </Providers>
      </body>
    </html>
  )
}
