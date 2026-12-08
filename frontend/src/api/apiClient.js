import { useAuthStore } from '../stores/authStore.js'

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
let refreshPromise = null

const TOKEN_REFRESH_SKEW_MS = 2 * 60 * 1_000

export class ApiError extends Error {
  constructor(message, status, code, detail = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export function isAccessTokenExpiringSoon(token, skewMs = TOKEN_REFRESH_SKEW_MS) {
  if (!token || typeof token !== 'string') return true
  try {
    const encodedPayload = token.split('.')[1]
    if (!encodedPayload) return true
    const normalizedPayload = encodedPayload.replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(window.atob(normalizedPayload.padEnd(Math.ceil(normalizedPayload.length / 4) * 4, '=')))
    return !Number.isFinite(payload.exp) || (payload.exp * 1_000) - Date.now() <= skewMs
  } catch {
    return true
  }
}

export async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (!response.ok || !payload?.access_token || !payload?.user?.role) {
          throw new Error('Your session has expired')
        }
        useAuthStore.getState().setSession({
          accessToken: payload.access_token,
          user: payload.user,
        })
        return payload.access_token
      })
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

export async function apiRequest(path, options = {}, hasRetried = false) {
  const { responseType, ...requestOptions } = options
  const headers = new Headers(options.headers)
  const token = useAuthStore.getState().accessToken

  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  if (options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...requestOptions,
    headers,
    credentials: 'include',
  })

  // Login/refresh must not recursively trigger another refresh request.
  if (response.status === 401 && !hasRetried && path !== '/auth/login' && path !== '/auth/refresh') {
    try {
      await refreshAccessToken()
      return apiRequest(path, options, true)
    } catch (error) {
      useAuthStore.getState().clearSession()
      if (window.location.pathname !== '/login') {
        window.location.assign('/login')
      }
      throw error
    }
  }

  const contentType = response.headers.get('content-type') ?? ''
  const payload = responseType === 'blob' && response.ok
    ? await response.blob()
    : contentType.includes('application/json')
      ? await response.json()
      : await response.text()

  if (!response.ok) {
    const detail = payload?.detail
    const validationMessage = Array.isArray(detail)
      ? detail.map((item) => {
        const field = Array.isArray(item.loc)
          ? item.loc.filter((part) => part !== 'body').join('.')
          : ''
        return `${field ? `${field}: ` : ''}${item.msg ?? 'Invalid value'}`
      }).join('; ')
      : ''
    const message = typeof detail === 'string'
      ? detail
      : detail?.message ?? validationMessage ?? payload?.message ?? 'The request could not be completed.'
    throw new ApiError(message, response.status, detail?.code, detail)
  }

  return payload
}
