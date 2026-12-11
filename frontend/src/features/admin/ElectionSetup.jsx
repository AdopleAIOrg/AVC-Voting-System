import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'

import { adminApi } from '../../api/adminApi.js'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { formatIstDateTime } from '../../utils/dateTime.js'
import { useAdminElectionSelection } from './useAdminElectionSelection.js'
import electionChevron from './assets/election/chevron.svg'

function formatTimestamp(value) {
  if (!value) return 'Not recorded'
  const timestamp = formatIstDateTime(value)
  return timestamp === '—' ? 'Not recorded' : timestamp
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const days = Math.floor(totalSeconds / 86_400)
  const hours = Math.floor((totalSeconds % 86_400) / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60
  const clock = [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':')
  return `${days ? `${days}d ` : ''}${clock}`
}

function electionTimer(election, now) {
  if (!election.start_time) return 'Not started'
  const startedAt = new Date(election.start_time).getTime()
  if (Number.isNaN(startedAt)) return 'Not recorded'
  const stoppedAt = election.end_time ? new Date(election.end_time).getTime() : now
  const duration = formatDuration(stoppedAt - startedAt)
  return election.status === 'OPEN' ? `Elapsed ${duration}` : `Duration ${duration}`
}

function ElectionMetricIcon({ name }) {
  const iconPaths = {
    positions: <><circle cx="12" cy="7" r="3.2" /><circle cx="5" cy="10" r="2.2" /><circle cx="19" cy="10" r="2.2" /><path d="M5 20v-1.4a7 7 0 0 1 14 0V20M1.8 19v-1.2a4 4 0 0 1 3-3.9M22.2 19v-1.2a4 4 0 0 0-3-3.9" /></>,
    started: <><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M7.5 2.8v4.4M16.5 2.8v4.4M3.5 9.5h17M8 13h.1M12 13h.1M16 13h.1M8 17h.1M12 17h.1" /></>,
    ended: <><rect x="3.5" y="4.5" width="17" height="17" rx="2" /><path d="M7.5 2.5v4M16.5 2.5v4M3.5 9h17" /><circle cx="17.2" cy="17.2" r="4.2" /><path d="m15.5 17.2 1.2 1.2 2.2-2.5" /></>,
    timer: <><circle cx="12" cy="13" r="8.5" /><path d="M9 2.5h6M12 4.5v2M12 13l3.5-3M12 13V8" /></>,
    status: <><path d="M5 22V3M6 4h13l-2.5 4L19 12H6" /></>,
  }

  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
      <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">{iconPaths[name]}</g>
    </svg>
  )
}

export default function ElectionSetup() {
  const queryClient = useQueryClient()
  const [isCreating, setIsCreating] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [name, setName] = useState('')
  const [electionDate, setElectionDate] = useState('')
  const [positionCount, setPositionCount] = useState('7')
  const [serversConfirmed, setServersConfirmed] = useState(false)
  const [clockNow, setClockNow] = useState(Date.now())
  const [confirmation, setConfirmation] = useState(null)

  const electionsQuery = useQuery({
    queryKey: ['admin', 'elections'],
    queryFn: adminApi.getElections,
  })
  const [selectedElectionId, setSelectedElectionId] = useAdminElectionSelection(electionsQuery)
  const elections = electionsQuery.data ?? []
  const selectedElectionSummary = useMemo(
    () => elections.find((item) => String(item.id) === selectedElectionId) ?? null,
    [elections, selectedElectionId],
  )
  const electionDetailsQuery = useQuery({
    queryKey: ['admin', 'election', selectedElectionId],
    queryFn: () => adminApi.getElection(selectedElectionId),
    enabled: Boolean(selectedElectionId) && !isCreating,
  })
  const selectedElection = electionDetailsQuery.data ?? selectedElectionSummary
  const election = isCreating ? null : selectedElection

  useEffect(() => {
    if (isCreating || isEditing) return
    setName(selectedElection?.name ?? '')
    setElectionDate(selectedElection?.election_date ?? '')
    setPositionCount(String(selectedElection?.position_count ?? 7))
  }, [isCreating, isEditing, selectedElection])

  useEffect(() => {
    if (election?.status !== 'OPEN' || !election.start_time) return undefined
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [election?.id, election?.start_time, election?.status])

  useEffect(() => {
    if (!isCreating && !isEditing) return undefined

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsCreating(false)
        setIsEditing(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isCreating, isEditing])

  const saveMutation = useMutation({
    mutationFn: ({ electionId, payload }) => electionId == null
      ? adminApi.createElection(payload)
      : adminApi.updateElection(electionId, payload),
    onSuccess: (savedElection, variables) => {
      queryClient.setQueryData(['admin', 'elections'], (current = []) => [
        savedElection,
        ...current.filter((item) => item.id !== savedElection.id),
      ])
      queryClient.setQueryData(['admin', 'election', String(savedElection.id)], savedElection)
      setSelectedElectionId(String(savedElection.id))
      // Keep the new-election form open after a create response. A successful
      // update returns to the selected election details.
      if (variables.electionId != null) {
        setIsCreating(false)
        setIsEditing(false)
      }
      queryClient.invalidateQueries({ queryKey: ['admin', 'election', 'readiness'] })
    },
  })

  const readinessQuery = useQuery({
    queryKey: ['admin', 'election', 'readiness', election?.id],
    queryFn: () => adminApi.getElectionReadiness(election.id),
    enabled: election?.status === 'DRAFT',
  })

  const openMutation = useMutation({
    mutationFn: adminApi.openElection,
    onSuccess: (openedElection) => {
      queryClient.setQueryData(['admin', 'elections'], (current = []) => [
        openedElection,
        ...current.filter((item) => item.id !== openedElection.id),
      ])
      queryClient.setQueryData(['admin', 'election', String(openedElection.id)], openedElection)
      queryClient.invalidateQueries({ queryKey: ['admin', 'election', 'readiness'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'positions'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'systems'] })
      setServersConfirmed(false)
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ['admin', 'election', 'readiness'] }),
  })

  const stopMutation = useMutation({
    mutationFn: adminApi.stopElection,
    onSuccess: (stoppedElection) => {
      queryClient.setQueryData(['admin', 'elections'], (current = []) => [
        stoppedElection,
        ...current.filter((item) => item.id !== stoppedElection.id),
      ])
      queryClient.setQueryData(['admin', 'election', String(stoppedElection.id)], stoppedElection)
      queryClient.invalidateQueries({ queryKey: ['admin', 'election', 'readiness'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'positions'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'systems'] })
    },
  })

  if (electionsQuery.isPending) {
    return <section className="election-setup-card" role="status">Loading elections…</section>
  }

  if (electionsQuery.isError) {
    return (
      <section className="election-setup-card">
        <p className="form-error" role="alert">{electionsQuery.error.message}</p>
        <button className="button button-primary" onClick={() => electionsQuery.refetch()} type="button">Retry</button>
      </section>
    )
  }

  function handleSubmit(event) {
    event.preventDefault()
    if (saveMutation.isPending) return
    saveMutation.mutate({
      electionId: isCreating ? null : election.id,
      payload: {
        name: name.trim(),
        election_date: electionDate,
        position_count: Number(positionCount),
      },
    })
  }

  function beginCreate() {
    setName('')
    setElectionDate('')
    setPositionCount('7')
    setIsCreating(true)
    setIsEditing(false)
    setServersConfirmed(false)
    saveMutation.reset()
  }

  function beginEdit() {
    setName(selectedElection?.name ?? '')
    setElectionDate(selectedElection?.election_date ?? '')
    setPositionCount(String(selectedElection?.position_count ?? 7))
    setIsEditing(true)
    saveMutation.reset()
  }

  function cancelForm() {
    setIsCreating(false)
    setIsEditing(false)
    saveMutation.reset()
  }

  const readiness = readinessQuery.data
  const readinessChecks = readiness?.checks
  const hasUnsavedChanges = Boolean(election) && (
    name.trim() !== election.name
    || electionDate !== election.election_date
    || Number(positionCount) !== election.position_count
  )
  const checkLabels = {
    positions: 'Positions and vote limits are configured',
    candidates: 'Every position has enough active candidates',
    voters: 'Voters have been imported',
    entry_officers: 'At least one active entry officer is available',
    systems: 'At least one active voting system is registered',
    booth_officers: 'Every booth has an active booth officer',
    system_booth_officers: 'Every active system is assigned to a booth with an active officer',
    servers: 'At least two API servers are healthy',
    single_open_election: 'No other election is open',
  }

  return (
    <>
    <section className="election-setup-card" aria-labelledby="election-details-title">
      <div className="election-setup-heading">
        <div className="election-heading-title">
          <span className="election-heading-icon" aria-hidden="true">
            <svg fill="none" viewBox="0 0 40 40">
              <path d="M8 14h24v19H8zM5 14h30v5H5zM12 12l8-9 8 9M17 14l6-9M15 23h10M20 20v9" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
            </svg>
          </span>
          <span className="election-heading-divider" aria-hidden="true" />
          <h2 id="election-details-title">Election Details</h2>
        </div>
        <div className="election-setup-heading-actions">
          {selectedElection?.status === 'DRAFT' ? (
            <button className="button button-secondary election-header-button" onClick={beginEdit} type="button">
              <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m4 16.8-.8 4 4-.8L20 7.2 16.8 4 4 16.8ZM14.9 5.9l3.2 3.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" /></svg>
              <span>Update Election</span>
            </button>
          ) : null}
          <button className="button button-primary election-header-button" onClick={beginCreate} type="button">
            <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="M12 4v16M4 12h16" stroke="currentColor" strokeLinecap="round" strokeWidth="2.2" /></svg>
            <span>New Election</span>
          </button>
        </div>
      </div>

      {!isCreating ? (
        <div className="election-picker-row election-picker-band">
          <label className="form-field" htmlFor="election-picker">
            <span>Choose Election <b aria-hidden="true">*</b></span>
            <select
              className="election-picker-select"
              disabled={isEditing || elections.length === 0}
              id="election-picker"
              onChange={(event) => setSelectedElectionId(event.target.value)}
              value={selectedElectionId}
            >
              {elections.length === 0 ? <option value="">No elections created</option> : null}
              {elections.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.name} · {item.status}
                </option>
              ))}
            </select>
            <img className="election-picker-chevron" src={electionChevron} alt="" />
          </label>
        </div>
      ) : null}

      {electionDetailsQuery.isError ? (
        <p className="form-error" role="alert">{electionDetailsQuery.error.message}</p>
      ) : null}
      {!election && !isCreating ? (
        <p className="election-empty-note">Create an election to configure its schedule.</p>
      ) : null}

      <dl className="election-meta-grid">
        <div className="election-meta-card election-meta-card-positions">
          <div className="election-meta-heading"><span className="election-meta-icon"><ElectionMetricIcon name="positions" /></span><dt>Positions</dt></div>
          <dd className="election-meta-value election-meta-value-count">{election?.position_count ?? '—'}</dd>
        </div>
        <div className="election-meta-card">
          <div className="election-meta-heading"><span className="election-meta-icon"><ElectionMetricIcon name="started" /></span><dt>Started At</dt></div>
          <dd className="election-meta-value">{formatTimestamp(election?.start_time)}</dd>
        </div>
        <div className="election-meta-card">
          <div className="election-meta-heading"><span className="election-meta-icon"><ElectionMetricIcon name="ended" /></span><dt>Ended At</dt></div>
          <dd className="election-meta-value">{election?.end_time ? formatTimestamp(election.end_time) : election?.status === 'OPEN' ? 'In Progress' : 'Not recorded'}</dd>
        </div>
        <div className="election-meta-card">
          <div className="election-meta-heading"><span className="election-meta-icon"><ElectionMetricIcon name="timer" /></span><dt>Election Timer</dt></div>
          <dd className="election-meta-value" aria-live="polite">{election ? electionTimer(election, clockNow) : 'Not started'}</dd>
        </div>
        <div className="election-meta-card">
          <div className="election-meta-heading"><span className="election-meta-icon"><ElectionMetricIcon name="status" /></span><dt>Current Status</dt></div>
          <dd className="election-meta-value"><span className={`election-status-pill election-status-pill-${election?.status?.toLowerCase() ?? 'none'} ${election?.status === 'OPEN' ? 'is-open' : ''}`}><i />{election?.status ?? 'Not selected'}</span></dd>
        </div>
      </dl>

      {election?.status === 'DRAFT' ? (
        <section className="election-readiness" aria-labelledby="election-readiness-title">
          <div className="election-readiness-heading">
            <div>
              <h3 id="election-readiness-title">Pre-flight checklist</h3>
              <p>Complete these checks before starting the election. Starting locks election configuration.</p>
            </div>
            {readinessQuery.isError ? (
              <button className="button button-secondary" onClick={() => readinessQuery.refetch()} type="button">Retry</button>
            ) : null}
          </div>
          {readinessQuery.isPending ? <p className="election-readiness-message" role="status">Checking election setup…</p> : null}
          {readinessQuery.isError ? <p className="form-error" role="alert">{readinessQuery.error.message}</p> : null}
          {readinessChecks ? (
            <ul className="election-readiness-list">
              {Object.entries(readinessChecks).filter(([key]) => key !== 'ballot_total').map(([key, check]) => {
                const checkReady = key === 'positions'
                  ? check.ready && readinessChecks.ballot_total?.ready
                  : check.ready || (key === 'servers' && serversConfirmed)
                const actual = key === 'servers' && serversConfirmed ? 'Confirmed by administrator' : check.actual
                return (
                  <li className={checkReady ? 'is-ready' : 'is-incomplete'} key={key}>
                    <input
                      aria-label={checkLabels[key] ?? key}
                      checked={checkReady}
                      className="election-readiness-checkbox"
                      disabled={key !== 'servers'}
                      onChange={(event) => {
                        if (key === 'servers') setServersConfirmed(event.target.checked)
                      }}
                      type="checkbox"
                    />
                    <div>
                      <strong>{checkLabels[key] ?? key}</strong>
                      <small>{key === 'positions' ? `${check.actual} / ${check.expected} positions${readinessChecks.ballot_total?.ready ? '' : ' · Vote limits need review'}`
                              : key === 'candidates' ? `${check.actual} active candidates · ${check.positions?.filter((position) => !position.ready).map((position) => `${position.position_name_en}: ${position.actual}/${position.required}`).join(', ') || 'all positions meet their limits'}`
                            : key === 'voters' ? `${check.actual} voters`
                              : key === 'entry_officers' ? `${check.actual} active entry officers`
                                : key === 'systems' ? `${check.actual} active systems`
                                  : key === 'system_booth_officers' ? check.actual
                              : key === 'booth_officers' ? `${check.actual}; ${check.expected}`
                                : key === 'single_open_election' ? (check.ready ? 'None found' : `${check.actual} other open elections`)
                                  : actual}</small>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : null}
          {readiness ? (
            <div className="election-open-form">
              {openMutation.isError ? <p className="form-error" role="alert">{openMutation.error.message}</p> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {election?.status === 'OPEN' && stopMutation.isError ? (
        <p className="form-error" role="alert">{stopMutation.error.message}</p>
      ) : null}

      <div className="election-status-actions" aria-label="Election status actions">
        <button
          className="button button-primary election-save-button"
          disabled={election?.status !== 'DRAFT' || hasUnsavedChanges || !readiness?.ready || !serversConfirmed || openMutation.isPending}
          onClick={() => {
            setConfirmation({
              title: 'Start election?',
              message: 'Start this election now? Setup changes will be locked.',
              confirmLabel: 'Start election',
              onConfirm: () => openMutation.mutate({ election_id: election.id, confirm_servers_healthy: true }),
            })
          }}
          type="button"
        >
          {openMutation.isPending ? 'Starting…' : 'Start'}
        </button>
        <button
          className="button button-danger election-save-button"
          disabled={election?.status !== 'OPEN' || stopMutation.isPending}
          onClick={() => {
            setConfirmation({
              title: 'Stop election?',
              message: 'Stop this election now? Voting will no longer be available.',
              confirmLabel: 'Stop election',
              variant: 'danger',
              onConfirm: () => stopMutation.mutate(election.id),
            })
          }}
          type="button"
        >
          {stopMutation.isPending ? 'Stopping…' : 'Stop'}
        </button>
      </div>
    </section>
    {(isCreating || isEditing) ? createPortal(
      <div
        className="election-modal-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) cancelForm()
        }}
      >
        <section
          aria-labelledby="election-modal-title"
          aria-modal="true"
          className="election-modal"
          role="dialog"
        >
          <div className="election-modal-heading">
            <div>
              <span className="election-modal-kicker">Election Setup</span>
              <h2 id="election-modal-title">{isEditing ? 'Update Election' : 'New Election'}</h2>
              <p>{isEditing ? 'Edit the draft election details.' : 'Enter the details to create a new election.'}</p>
            </div>
            <button aria-label="Close dialog" className="election-modal-close" onClick={cancelForm} type="button">×</button>
          </div>
          <form className="election-setup-form election-modal-form" id="election-setup-form" onSubmit={handleSubmit}>
            <label className="form-field" htmlFor="election-name">
              <span>Election Name *</span>
              <input autoComplete="off" autoFocus id="election-name" maxLength={200} onChange={(event) => setName(event.target.value)} placeholder="Enter the election name" required value={name} />
            </label>
            <label className="form-field" htmlFor="election-date">
              <span>Election Date *</span>
              <input id="election-date" onChange={(event) => setElectionDate(event.target.value)} required type="date" value={electionDate} />
            </label>
            <label className="form-field" htmlFor="election-position-count">
              <span>Number of Positions *</span>
              <input
                id="election-position-count"
                max="23"
                min="1"
                onChange={(event) => setPositionCount(event.target.value)}
                required
                type="number"
                value={positionCount}
              />
            </label>
            {saveMutation.isError ? <p className="form-error" role="alert">{saveMutation.error.message}</p> : null}
            {saveMutation.isSuccess ? <p className="election-save-success" role="status">Election saved.</p> : null}
            <div className="election-modal-actions">
              <button className="button button-secondary" onClick={cancelForm} type="button">Cancel</button>
              <button className="button button-primary" disabled={saveMutation.isPending || saveMutation.isSuccess} type="submit">
                {saveMutation.isPending ? 'Saving…' : isEditing ? 'Save Changes' : saveMutation.isSuccess ? 'Saved' : 'Create Election'}
              </button>
            </div>
          </form>
        </section>
      </div>,
      document.body,
    ) : null}
    <ConfirmDialog
      cancelLabel="Cancel"
      confirmLabel={confirmation?.confirmLabel}
      isOpen={Boolean(confirmation)}
      message={confirmation?.message}
      onCancel={() => setConfirmation(null)}
      onConfirm={() => {
        confirmation?.onConfirm()
        setConfirmation(null)
      }}
      title={confirmation?.title}
      variant={confirmation?.variant}
    />
    </>
  )
}
