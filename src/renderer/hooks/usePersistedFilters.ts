import { useEffect, useRef, useCallback, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

/**
 * Persists filter state to URL search params for shareable/bookmarkable filtered views
 */
export function useUrlFilters<T extends Record<string, unknown>>(
  filterKeys: (keyof T)[],
  defaults: Partial<T> = {}
): [T, (key: keyof T, value: unknown) => void, () => void] {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isInitialMount = useRef(true)

  // Read initial values from URL
  const initialFilters = useRef<T>({} as T)
  if (isInitialMount.current) {
    const urlFilters: Partial<T> = {}
    filterKeys.forEach((key) => {
      const paramValue = searchParams.get(key as string)
      if (paramValue !== null) {
        try {
          // Try to parse as JSON for complex types
          urlFilters[key] = JSON.parse(paramValue)
        } catch {
          // Fall back to string
          urlFilters[key] = paramValue as T[keyof T]
        }
      }
    })
    initialFilters.current = { ...defaults, ...urlFilters } as T
    isInitialMount.current = false
  }

  const [filters, setFilters] = useState<T>(initialFilters.current)

  const setFilter = useCallback((key: keyof T, value: unknown) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value }
      // Update URL
      const newParams = new URLSearchParams(searchParams)
      filterKeys.forEach((k) => {
        const val = next[k]
        if (val === undefined || val === null || val === '') {
          newParams.delete(k as string)
        } else if (typeof val === 'object') {
          newParams.set(k as string, JSON.stringify(val))
        } else {
          newParams.set(k as string, String(val))
        }
      })
      // Use replace to avoid history clutter
      navigate(`${location.pathname}?${newParams.toString()}`, { replace: true })
      return next
    })
  }, [searchParams, navigate, location.pathname, filterKeys])

  const clearFilters = useCallback(() => {
    setFilters(defaults as T)
    const newParams = new URLSearchParams(searchParams)
    filterKeys.forEach((k) => newParams.delete(k as string))
    navigate(`${location.pathname}?${newParams.toString()}`, { replace: true })
  }, [searchParams, navigate, location.pathname, filterKeys, defaults])

  return [filters, setFilter, clearFilters]
}

/**
 * Persists state to localStorage with optional namespace
 */
export function usePersistedState<T>(key: string, initialValue: T, namespace = 'barkat'): [T, React.Dispatch<React.SetStateAction<T>>] {
  const fullKey = `${namespace}.${key}`
  const [state, setState] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(fullKey)
      if (stored !== null) {
        return JSON.parse(stored)
      }
    } catch {
      // Ignore parse errors
    }
    return initialValue
  })

  useEffect(() => {
    try {
      localStorage.setItem(fullKey, JSON.stringify(state))
    } catch {
      // Ignore write errors (quota, etc.)
    }
  }, [fullKey, state])

  return [state, setState]
}

/**
 * Combined hook: persists to localStorage AND URL for critical filters
 */
export function useHybridFilters<T extends Record<string, unknown>>(
  defaults: Partial<T> = {},
  options: {
    namespace?: string
    persistToUrl?: (keyof T)[]
    persistToStorage?: (keyof T)[]
  } = {}
) {
  const { namespace = 'barkat', persistToUrl = [], persistToStorage = [] } = options
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isInitialMount = useRef(true)

  // Initialize from both sources
  const initialFilters = useRef<T>({} as T)
  if (isInitialMount.current) {
    const merged: Partial<T> = { ...defaults }

    // 1. URL params (highest priority for shareable filters)
    persistToUrl.forEach((key) => {
      const paramValue = searchParams.get(key as string)
      if (paramValue !== null) {
        try {
          merged[key] = JSON.parse(paramValue)
        } catch {
          merged[key] = paramValue as T[keyof T]
        }
      }
    })

    // 2. localStorage (for user preferences)
    persistToStorage.forEach((key) => {
      if (merged[key] === undefined) {
        try {
          const stored = localStorage.getItem(`${namespace}.filter.${key as string}`)
          if (stored !== null) {
            merged[key] = JSON.parse(stored)
          }
        } catch {
          // Ignore
        }
      }
    })

    initialFilters.current = merged as T
    isInitialMount.current = false
  }

  const [filters, setFilters] = useState<T>(initialFilters.current)

  const setFilter = useCallback((key: keyof T, value: unknown) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value }

      // Update URL if key is in persistToUrl
      if (persistToUrl.includes(key)) {
        const newParams = new URLSearchParams(searchParams)
        const val = next[key]
        if (val === undefined || val === null || val === '') {
          newParams.delete(key as string)
        } else if (typeof val === 'object') {
          newParams.set(key as string, JSON.stringify(val))
        } else {
          newParams.set(key as string, String(val))
        }
        navigate(`${location.pathname}?${newParams.toString()}`, { replace: true })
      }

      // Update localStorage if key is in persistToStorage
      if (persistToStorage.includes(key)) {
        try {
          const val = next[key]
          if (val === undefined || val === null || val === '') {
            localStorage.removeItem(`${namespace}.filter.${key as string}`)
          } else {
            localStorage.setItem(`${namespace}.filter.${key as string}`, JSON.stringify(val))
          }
        } catch {
          // Ignore
        }
      }

      return next
    })
  }, [searchParams, navigate, location.pathname, persistToUrl, persistToStorage, namespace])

  const clearFilters = useCallback(() => {
    setFilters(defaults as T)
    const newParams = new URLSearchParams(searchParams)
    persistToUrl.forEach((k) => newParams.delete(k as string))
    navigate(`${location.pathname}?${newParams.toString()}`, { replace: true })
    persistToStorage.forEach((k) => {
      localStorage.removeItem(`${namespace}.filter.${k as string}`)
    })
  }, [searchParams, navigate, location.pathname, persistToUrl, persistToStorage, namespace, defaults])

  return [filters, setFilter, clearFilters] as const
}

/**
 * Hook for persisting page-specific UI state (sidebar collapse, table density, etc.)
 */
export function useUiState<T extends Record<string, unknown>>(pageKey: string, defaults: T): [T, (key: keyof T, value: unknown) => void] {
  const fullKey = `barkat.ui.${pageKey}`
  const [state, setState] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(fullKey)
      if (stored !== null) {
        return { ...defaults, ...JSON.parse(stored) }
      }
    } catch {
      // Ignore
    }
    return defaults
  })

  const setUiValue = useCallback((key: keyof T, value: unknown) => {
    setState((prev) => {
      const next = { ...prev, [key]: value }
      try {
        localStorage.setItem(fullKey, JSON.stringify(next))
      } catch {
        // Ignore
      }
      return next
    })
  }, [fullKey])

  return [state, setUiValue]
}