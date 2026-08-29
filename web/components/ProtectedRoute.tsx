"use client"
import React, { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Spin } from 'antd'
import { useAuth } from '@/contexts/AuthContext'
import { isCloudMode } from '@/services/apiClient'

interface ProtectedRouteProps {
  children: React.ReactNode
  permission?: string
  role?: string
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, permission, role }) => {
  const router = useRouter()
  const { isAuthenticated, isLoading, hasPermission, hasRole } = useAuth()

  useEffect(() => {
    if (!isCloudMode()) return
    if (isLoading) return

    if (!isAuthenticated) {
      router.push('/login')
    } else if (permission && !hasPermission(permission)) {
      router.push('/')
    } else if (role && !hasRole(role)) {
      router.push('/')
    }
  }, [isAuthenticated, isLoading, permission, role, hasPermission, hasRole, router])

  // Offline mode (no API URL) — bypass auth entirely
  if (!isCloudMode()) {
    return <>{children}</>
  }

  if (isLoading) {
    return (
      <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin size="large" />
      </div>
    )
  }

  if (!isAuthenticated) {
    return null
  }

  if (permission && !hasPermission(permission)) {
    return null
  }

  if (role && !hasRole(role)) {
    return null
  }

  return <>{children}</>
}

export default ProtectedRoute