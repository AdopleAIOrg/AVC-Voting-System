import { useEffect } from 'react'

import { useElectionSelectionStore } from '../../stores/electionSelectionStore.js'

export function useAdminElectionSelection(electionsQuery) {
  const storedId = useElectionSelectionStore((state) => state.selectedElectionId)
  const setSelectedElectionId = useElectionSelectionStore((state) => state.setSelectedElectionId)
  const elections = electionsQuery.data ?? []
  let selectedElectionId = storedId
  if (electionsQuery.isError) {
    selectedElectionId = ''
  } else if (electionsQuery.isSuccess && !elections.some((election) => String(election.id) === storedId)) {
    selectedElectionId = String(elections[0]?.id ?? '')
  }

  useEffect(() => {
    if (electionsQuery.isSuccess && selectedElectionId !== storedId) {
      setSelectedElectionId(selectedElectionId)
    }
  }, [electionsQuery.isSuccess, selectedElectionId, setSelectedElectionId, storedId])

  return [selectedElectionId, setSelectedElectionId]
}
