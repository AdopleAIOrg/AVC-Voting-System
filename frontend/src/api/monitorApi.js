import { apiRequest } from './apiClient.js'

export const monitorApi = {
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
