"use client"
import React from 'react'
import { usePathname } from 'next/navigation'
import ProtectedRoute from './ProtectedRoute'

// Route-level guard mirroring Electron App.tsx:
//   outer <ProtectedRoute> (authentication) wrapping Layout, plus
//   per-route <ProtectedRoute permission="X:read"> (authorization).
// Public routes (/login, /reset-password) render without a guard,
// exactly like the Electron routes declared outside ProtectedRoute.
// /pay/:token is also public — the payment-link token IS the auth
// (resident-facing direct-UPI payment-link page; staff links lead here).
const ROUTE_PERMISSIONS: Record<string, string> = {
  '/': 'dashboard:read',
  '/projects': 'projects:read',
  '/units': 'units:read',
  '/billing': 'letters:read',
  '/payments': 'payments:read',
  '/reports': 'reports:read',
  '/settings': 'settings:read',
}

const PUBLIC_ROUTES = ['/login', '/reset-password']

const RouteGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const pathname = usePathname() ?? ''
  if (PUBLIC_ROUTES.includes(pathname) || pathname.startsWith('/pay/')) {
    return <>{children}</>
  }
  return <ProtectedRoute permission={ROUTE_PERMISSIONS[pathname]}>{children}</ProtectedRoute>
}

export default RouteGuard
