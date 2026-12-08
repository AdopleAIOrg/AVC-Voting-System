import { ApiError } from './apiClient.js'

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

function webSocketUrl(path) {
  if (/^https?:\/\//i.test(API_BASE_URL)) {
    return API_BASE_URL.replace(/^http/i, 'ws') + path.replace(/^\/api/, '')
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}${API_BASE_URL}${path.replace(/^\/api/, '')}`
}

async function boothRequest(path, deviceToken, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${deviceToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  let payload
  try {
    payload = await response.json()
  } catch {
    if (response.ok) {
      throw new ApiError(
        'The voting terminal received an invalid server response.',
        response.status,
        'INVALID_SERVER_RESPONSE',
      )
    }
    payload = {}
  }
  if (!response.ok) {
    const detail = payload?.detail
    const error = new Error(detail?.message || 'The voting terminal request could not be completed.')
    error.code = detail?.code
    error.status = response.status
    throw error
  }
  return payload
}

export const boothApi = {
  connectWebSocket(deviceToken, onMessage, onStateChange) {
    const socket = new WebSocket(webSocketUrl('/api/booth/ws'))
    socket.onopen = () => {
      onStateChange?.('OPEN')
      socket.send(JSON.stringify({ type: 'AUTHENTICATE', device_token: deviceToken }))
    }
    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'PING') {
          try {
            socket.send(JSON.stringify({ type: 'PONG' }))
          } catch {
            onStateChange?.('ERROR')
          }
          return
        }
        if (message.type === 'CONNECTED') {
          onStateChange?.('AUTHENTICATED')
        }
        onMessage?.(message)
      } catch {
        onStateChange?.('ERROR')
      }
    }
    socket.onerror = () => onStateChange?.('ERROR')
    socket.onclose = (event) => {
      if (event.code === 1008) {
        onStateChange?.('AUTH_ERROR')
      } else if (event.code === 4001) {
        onStateChange?.('REPLACED')
      } else {
        onStateChange?.('CLOSED')
      }
    }
    return socket
  },

  getSession(deviceToken) {
    return boothRequest('/booth/session', deviceToken)
  },

  submitBallot(deviceToken, payload, expectedVoteCount = null) {
    return boothRequest('/booth/ballot', deviceToken, {
      method: 'POST',
      body: JSON.stringify(payload),
    }).then((receipt) => {
      if (
        receipt?.status !== 'SUBMITTED'
        || !Number.isInteger(receipt?.ballot_id)
        || receipt.ballot_id <= 0
        || (expectedVoteCount != null && receipt.vote_count !== expectedVoteCount)
      ) {
        throw new ApiError(
          'The ballot was not confirmed by the server. Keep the same request key and retry.',
          502,
          'INVALID_BALLOT_RECEIPT',
          receipt,
        )
      }
      return receipt
    })
  },
}
