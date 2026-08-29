import type { Metadata } from 'next'
import './globals.css'
import Providers from '@/contexts/Providers'
import AppShell from '@/components/AppShell'

export const metadata: Metadata = {
  title: 'Barkat',
  description: 'Housing society management dashboard',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, minHeight: '100vh' }}>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  )
}
