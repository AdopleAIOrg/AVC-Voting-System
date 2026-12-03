import { create } from 'zustand'

export const useElectionSelectionStore = create((set) => ({
  selectedElectionId: '',
  setSelectedElectionId: (id) => set({ selectedElectionId: String(id) }),
  clearSelectedElection: () => set({ selectedElectionId: '' }),
}))
