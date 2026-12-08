import { apiRequest } from './apiClient.js'

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

function webSocketUrl(path) {
  if (/^https?:\/\//i.test(API_BASE_URL)) {
    return API_BASE_URL.replace(/^http/i, 'ws') + path.replace(/^\/api/, '')
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}${API_BASE_URL}${path.replace(/^\/api/, '')}`
}

export const monitorApi = {
  connectWebSocket(accessToken, onMessage, onStateChange) {
    const socket = new WebSocket(webSocketUrl('/api/monitor/ws'))
    socket.onopen = () => {
      onStateChange?.('OPEN')
      socket.send(JSON.stringify({ type: 'AUTHENTICATE', access_token: accessToken }))
    }
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'PING') {
          socket.send(JSON.stringify({ type: 'PONG' }))
          return
        }
        if (message.type === 'CONNECTED') onStateChange?.('AUTHENTICATED')
        onMessage?.(message)
      } catch {
        onStateChange?.('ERROR')
      }
    }
    socket.onerror = () => onStateChange?.('ERROR')
    socket.onclose = (event) => {
      onStateChange?.(event.code === 1008 ? 'AUTH_ERROR' : 'CLOSED')
    }
    return socket
  },

  getBoard() {
    return apiRequest('/monitor/board')
  },

  findVoter(serial) {
    return apiRequest(`/monitor/voters?serial=${encodeURIComponent(serial)}`)
  },

  assignVoter(payload) {
    return apiRequest('/monitor/assign', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  resetSystem(systemId) {
    return apiRequest(`/monitor/systems/${systemId}/reset`, { method: 'POST' })
  },
}
