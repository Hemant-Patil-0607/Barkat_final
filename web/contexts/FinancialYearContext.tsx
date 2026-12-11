"use client"

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react'
import { getCurrentFinancialYear, getUpcomingFinancialYear, getPreviousFinancialYear, isValidFinancialYear } from '@/utils/financialYear'

interface FinancialYearContextType {
  financialYear: string
  setFinancialYear: (fy: string) => void
  availableYears: string[]
  currentFY: string
  upcomingFY: string
  previousFY: string
  refreshAvailableYears: () => Promise<void>
}

const FinancialYearContext = createContext<FinancialYearContextType | null>(null)

export const FinancialYearProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [financialYear, setFinancialYearState] = useState<string>(() => {
    // Try to restore from localStorage
    try {
      const stored = localStorage.getItem('barkat.financialYear')
      if (stored && isValidFinancialYear(stored)) {
        return stored
      }
    } catch {
      // Ignore
    }
    return getCurrentFinancialYear()
  })

  const [availableYears, setAvailableYears] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  const currentFY = getCurrentFinancialYear()
  const upcomingFY = getUpcomingFinancialYear(currentFY)
  const previousFY = getPreviousFinancialYear(currentFY)

  const refreshAvailableYears = useCallback(async () => {
    if (loading) return
    setLoading(true)
    try {
      // This would typically fetch from an API
      // For now, we'll generate a range of years
      const current = parseInt(currentFY.split('-')[0], 10)
      const years: string[] = []
      for (let i = current - 3; i <= current + 2; i++) {
        years.push(`${i}-${i + 1}`)
      }
      setAvailableYears(years)
    } catch (error) {
      console.error('Failed to load available financial years:', error)
    } finally {
      setLoading(false)
    }
  }, [currentFY, loading])

  const setFinancialYear = useCallback((fy: string) => {
    if (isValidFinancialYear(fy)) {
      setFinancialYearState(fy)
      localStorage.setItem('barkat.financialYear', fy)
    }
  }, [])

  // Load available years on mount
  useEffect(() => {
    refreshAvailableYears()
  }, [refreshAvailableYears])

  return (
    <FinancialYearContext.Provider
      value={{
        financialYear,
        setFinancialYear,
        availableYears,
        currentFY,
        upcomingFY,
        previousFY,
        refreshAvailableYears
      }}
    >
      {children}
    </FinancialYearContext.Provider>
  )
}

export const useFinancialYear = (): FinancialYearContextType => {
  const context = useContext(FinancialYearContext)
  if (!context) {
    throw new Error('useFinancialYear must be used within a FinancialYearProvider')
  }
  return context
}

export default FinancialYearContext