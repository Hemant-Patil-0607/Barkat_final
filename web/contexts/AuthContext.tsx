"use client"

import React, { createContext, useContext, useCallback, useEffect, useMemo, useState } from 'react'
import { apiClient, storeTokens, clearTokens, storeUser, getStoredUser, getAuthToken } from '../services/apiClient'

export interface AuthUser {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  projectIds: number[] | null
}

interface AuthContextValue {
  user: AuthUser | null
  isAuthenticated: boolean
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  hasPermission: (permission: string) => boolean
  hasRole: (role: string) => boolean
  refreshUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser<AuthUser>())
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    // If token exists but user not yet verified, we need to verify
    return getAuthToken() !== null && getStoredUser<AuthUser>() === null
  })

  const refreshUser = useCallback(async () => {
    const token = getAuthToken()
    if (!token) { setUser(null); setIsLoading(false); return }
    try {
      const res = await apiClient.auth.me()
      const u = (res as { user: AuthUser }).user
      setUser(u)
      storeUser(u)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : ''
      if (/401|Unauthorized|Invalid.*token|expired/i.test(msg)) {
        clearTokens()
        setUser(null)
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (getAuthToken()) {
      void refreshUser()
    } else {
      setIsLoading(false)
    }
  }, [refreshUser])

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiClient.auth.login(email, password)
    storeTokens(res.accessToken, res.refreshToken)
    const u = res.user as AuthUser
    // Fetch full user profile (with permissions/projectIds)
    try {
      const me = await apiClient.auth.me()
      const fullUser = (me as { user: AuthUser }).user
      setUser(fullUser)
      storeUser(fullUser)
    } catch {
      setUser(u)
      storeUser(u)
    }
  }, [])

  const logout = useCallback(async () => {
    const refreshToken = (() => { try { return window.localStorage.getItem('barkat_refresh_token') } catch { return null } })()
    try {
      await apiClient.auth.logout(refreshToken ?? undefined)
    } catch { /* ignore */ }
    clearTokens()
    setUser(null)
  }, [])

  const hasPermission = useCallback((permission: string): boolean => {
    if (!user) return false
    if (user.roles.includes('super_admin')) return true
    return user.permissions.includes(permission)
  }, [user])

  const hasRole = useCallback((role: string): boolean => {
    if (!user) return false
    return user.roles.includes(role)
  }, [user])

  const value = useMemo<AuthContextValue>(() => ({
    user,
    isAuthenticated: user !== null,
    isLoading,
    login,
    logout,
    hasPermission,
    hasRole,
    refreshUser,
  }), [user, isLoading, login, logout, hasPermission, hasRole, refreshUser])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
