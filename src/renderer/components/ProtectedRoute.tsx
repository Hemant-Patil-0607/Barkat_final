import React from 'react'
import { Navigate } from 'react-router-dom'
import { Spin } from 'antd'
import { useAuth } from '../context/AuthContext'
import { isCloudMode } from '../services/apiClient'

interface ProtectedRouteProps {
  children: React.ReactNode
  permission?: string
  role?: string
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, permission, role }) => {
  const { isAuthenticated, isLoading, hasPermission, hasRole } = useAuth()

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
    return <Navigate to="/login" replace />
  }

  if (permission && !hasPermission(permission)) {
    return <Navigate to="/" replace />
  }

  if (role && !hasRole(role)) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}

export default ProtectedRoute
