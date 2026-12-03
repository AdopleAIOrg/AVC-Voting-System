// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useElectionSelectionStore } from '../../stores/electionSelectionStore.js'
import { useAdminElectionSelection } from './useAdminElectionSelection.js'

const elections = [{ id: 1, name: 'First' }, { id: 2, name: 'Second' }]

function ElectionPicker({ query }) {
  const [selectedId, selectElection] = useAdminElectionSelection(query)
  return (
    <select aria-label="Election" onChange={(event) => selectElection(event.target.value)} value={selectedId}>
      {(query.data ?? []).map((election) => (
        <option key={election.id} value={election.id}>{election.name}</option>
      ))}
    </select>
  )
}

afterEach(() => {
  cleanup()
  useElectionSelectionStore.getState().clearSelectedElection()
})

describe('admin election selection', () => {
  it('uses the election chosen on one page when another page opens', () => {
    const query = { isSuccess: true, data: elections }
    const firstPage = render(<ElectionPicker query={query} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Election' }), { target: { value: '2' } })
    firstPage.unmount()

    render(<ElectionPicker query={query} />)
    expect(screen.getByRole('combobox', { name: 'Election' })).toHaveValue('2')
  })

  it('falls back to an available election when the selected one is removed', () => {
    useElectionSelectionStore.getState().setSelectedElectionId('2')
    render(<ElectionPicker query={{ isSuccess: true, data: [elections[0]] }} />)

    expect(screen.getByRole('combobox', { name: 'Election' })).toHaveValue('1')
    expect(useElectionSelectionStore.getState().selectedElectionId).toBe('1')
  })
})
