"use client"

import React, { createContext, useContext, useMemo, useState, useCallback } from 'react'

interface WorkingProjectContextValue {
  workingProjectId: number | null
  setWorkingProjectId: (id: number | null) => void
}

const STORAGE_KEY = 'barkat-working-project'

const getInitialWorkingProject = (): number | null => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'null' || stored === '') return null
    const num = Number(stored)
    if (!isNaN(num) && num > 0) return num
  } catch {
    // Ignore localStorage access errors
  }
  return null
}

const WorkingProjectContext = createContext<WorkingProjectContextValue | undefined>(undefined)

export const WorkingProjectProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [workingProjectIdState, setWorkingProjectIdState] = useState<number | null>(getInitialWorkingProject)

  const setWorkingProjectId = useCallback((id: number | null) => {
    setWorkingProjectIdState(id)
    try {
      window.localStorage.setItem(STORAGE_KEY, id === null ? 'null' : String(id))
    } catch {
      // Ignore localStorage write errors
    }
  }, [])

  const value = useMemo(
    () => ({
      workingProjectId: workingProjectIdState,
      setWorkingProjectId,
    }),
    [workingProjectIdState, setWorkingProjectId]
  )

  return (
    <WorkingProjectContext.Provider value={value}>
      {children}
    </WorkingProjectContext.Provider>
  )
}

export const useWorkingProject = (): WorkingProjectContextValue => {
  const context = useContext(WorkingProjectContext)
  if (!context) {
    throw new Error('useWorkingProject must be used within WorkingProjectProvider')
  }
  return context
}
