/**
 * API Client — dual-mode HTTP / IPC
 *
 * When `NEXT_PUBLIC_API_URL` or localStorage `barkat_api_url` is set, requests go
 * via HTTP (cloud mode, with JWT). Otherwise they fall back to `window.api`
 * (Electron IPC, local SQLite).
 *
 * This file is the single chokepoint for future migration: every page can
 * gradually switch from `window.api.*` to `apiClient.*` without breaking
 * offline mode.
 */

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function getApiBaseUrl(): string | null {
  // NEXT_PUBLIC_API_URL (build-time) takes precedence
  const envUrl = process.env.NEXT_PUBLIC_API_URL
  if (envUrl) return envUrl.replace(/\/$/, '')
  try {
    const stored = window.localStorage.getItem('barkat_api_url')
    if (stored) return stored.replace(/\/$/, '')
  } catch { /* ignore */ }
  return null
}

export function getAuthToken(): string | null {
  try { return window.localStorage.getItem('barkat_access_token') } catch { return null }
}

export function getRefreshToken(): string | null {
  try { return window.localStorage.getItem('barkat_refresh_token') } catch { return null }
}

export function isCloudMode(): boolean {
  return getApiBaseUrl() !== null
}

export function isAuthenticated(): boolean {
  return getAuthToken() !== null
}

// ---------------------------------------------------------------------------
// Token storage helpers (used by AuthContext)
// ---------------------------------------------------------------------------

export function storeTokens(accessToken: string, refreshToken: string): void {
  window.localStorage.setItem('barkat_access_token', accessToken)
  window.localStorage.setItem('barkat_refresh_token', refreshToken)
}

export function clearTokens(): void {
  window.localStorage.removeItem('barkat_access_token')
  window.localStorage.removeItem('barkat_refresh_token')
  window.localStorage.removeItem('barkat_user')
}

export function storeUser(user: unknown): void {
  window.localStorage.setItem('barkat_user', JSON.stringify(user))
}

export function getStoredUser<T>(): T | null {
  try {
    const raw = window.localStorage.getItem('barkat_user')
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}

// ---------------------------------------------------------------------------
// Response normalizer — converts Prisma camelCase to frontend snake_case
// ---------------------------------------------------------------------------

function camelToSnake(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeKeys(obj: any): any {
  if (obj === null || obj === undefined) return obj
  if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
    // Convert Prisma Decimal strings to numbers
    if (typeof obj === 'string' && /^\d+(\.\d+)?$/.test(obj) && obj.length < 20) {
      const n = Number(obj)
      if (Number.isFinite(n)) return n
    }
    return obj
  }
  if (Array.isArray(obj)) return obj.map(normalizeKeys)
  if (typeof obj === 'object' && obj.constructor === Object) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(obj)) {
      out[camelToSnake(k)] = normalizeKeys(v)
    }
    return out
  }
  return obj
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function httpFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const baseUrl = getApiBaseUrl()
  if (!baseUrl) throw new Error('API base URL not configured')

  const token = getAuthToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${baseUrl}${path}`, { ...options, headers })

  // Auto-refresh on 401
  if (res.status === 401 && getRefreshToken()) {
    const refreshed = await tryRefresh()
    if (refreshed) {
      headers['Authorization'] = `Bearer ${getAuthToken()}`
      const retry = await fetch(`${baseUrl}${path}`, { ...options, headers })
      if (!retry.ok) {
        const body = await retry.text()
        throw new Error(body || `HTTP ${retry.status}`)
      }
      if (retry.status === 204) return undefined as T
      return normalizeKeys(await retry.json()) as T
    }
  }

  if (!res.ok) {
    const body = await res.text()
    let message = body
    try {
      const json = JSON.parse(body) as { error?: string; message?: string }
      message = json.error ?? json.message ?? body
    } catch { /* use raw body */ }
    throw new Error(message || `HTTP ${res.status}`)
  }

  if (res.status === 204) return undefined as T
  return normalizeKeys(await res.json()) as T
}

let refreshPromise: Promise<boolean> | null = null
async function tryRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    const baseUrl = getApiBaseUrl()
    const refreshToken = getRefreshToken()
    if (!baseUrl || !refreshToken) return false
    try {
      const res = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      })
      if (!res.ok) { clearTokens(); return false }
      const data = await res.json() as { accessToken: string; refreshToken: string }
      storeTokens(data.accessToken, data.refreshToken)
      return true
    } catch { clearTokens(); return false }
  })()
  const result = await refreshPromise
  refreshPromise = null
  return result
}

// ---------------------------------------------------------------------------
// Public API — mirrors window.api shape but over HTTP when in cloud mode
// ---------------------------------------------------------------------------

export { normalizeKeys }

/** Build query string from object, omitting undefined/null values */
export function buildQuery(params?: Record<string, unknown>): string {
  if (!params) return ''
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null)
  if (entries.length === 0) return ''
  return '?' + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
}

export const apiClient = {
  /** Raw HTTP GET/POST helpers for new code */
  get: <T>(path: string) => httpFetch<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) => httpFetch<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) => httpFetch<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) => httpFetch<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  del: <T>(path: string) => httpFetch<T>(path, { method: 'DELETE' }),
  /** Multipart file upload with the same base-URL + Bearer auth (no JSON assumption) */
  uploadFile: async <T>(path: string, formData: FormData): Promise<T> => {
    const baseUrl = getApiBaseUrl()
    if (!baseUrl) throw new Error('API base URL not configured')
    const token = getAuthToken()
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: formData })
    if (!res.ok) {
      const body = await res.text()
      let message = body
      try {
        const json = JSON.parse(body) as { error?: string; message?: string }
        message = json.error ?? json.message ?? body
      } catch { /* use raw body */ }
      throw new Error(message || `HTTP ${res.status}`)
    }
    return normalizeKeys(await res.json()) as T
  },
  /** Binary download (PDF/XLSX) with the same base-URL + Bearer auth as httpFetch.
   *  PRA-W1 (readiness audit): optional AbortSignal so batch tasks can be cancelled
   *  (the original Acrobat-era Electron worker exposed the same capability). */
  fetchPdf: async (path: string, signal?: AbortSignal): Promise<Blob> => {
    const baseUrl = getApiBaseUrl()
    if (!baseUrl) throw new Error('API base URL not configured')
    const token = getAuthToken()
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    const res = await fetch(`${baseUrl}${path}`, { method: 'GET', headers, signal })
    if (!res.ok) {
      const body = await res.text()
      let message = body
      try {
        const json = JSON.parse(body) as { error?: string; message?: string }
        message = json.error ?? json.message ?? body
      } catch { /* use raw body */ }
      throw new Error(message || `HTTP ${res.status}`)
    }
    return res.blob()
  },

  /** Auth */
  auth: {
    login: (email: string, password: string) =>
      httpFetch<{ access_token: string; refresh_token: string; user: unknown }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    refresh: (refreshToken: string) =>
      httpFetch<{ access_token: string; refresh_token: string }>('/api/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      }),
    me: () => httpFetch<{ user: unknown }>('/api/auth/me', { method: 'GET' }),
    logout: (refreshToken?: string) =>
      httpFetch<{ success: boolean }>('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      }),
    changePassword: (currentPassword: string, newPassword: string) =>
      httpFetch<{ success: boolean }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
  },
}
