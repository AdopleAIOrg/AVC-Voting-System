import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { isAccessTokenExpiringSoon, refreshAccessToken } from '../../api/apiClient.js'
import { monitorApi } from '../../api/monitorApi.js'
import StatusBadge from '../../components/ui/StatusBadge.jsx'
import VoterPhoto from '../../components/ui/VoterPhoto.jsx'
import { useAuthStore } from '../../stores/authStore.js'
import dropdownChevron from './assets/dropdown-chevron.svg'
import searchActionIcon from './assets/search-action.svg'

const BOARD_RECOVERY_INTERVAL = 15_000
const BOARD_RECOVERY_JITTER = 3_000
const MONITOR_WS_MAX_ATTEMPTS = 5
const MONITOR_WS_BACKOFF_BASE = 1_000
const HEARTBEAT_STALE_MS = 10 * 60 * 1_000

function getSystemState(system) {
  if (!system.is_active || system.status === 'OFFLINE') return 'offline'
  if (system.status === 'OCCUPIED') return 'occupied'
  const lastSeen = system.last_seen_at ? new Date(system.last_seen_at).getTime() : 0
  if (!lastSeen || Date.now() - lastSeen > HEARTBEAT_STALE_MS) return 'attention'
  return 'free'
}

function getStateTone(state) {
  if (state === 'free') return 'success'
  if (state === 'occupied') return 'warning'
  if (state === 'attention') return 'danger'
  return 'neutral'
}

function VotingSystemSelect({ systems, value, onChange, t }) {
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const optionRefs = useRef([])
  const selectedIndex = systems.findIndex((system) => String(system.id) === value)
  const selectedSystem = selectedIndex >= 0 ? systems[selectedIndex] : null

  useEffect(() => {
    if (!isOpen) return undefined
    const handleOutsidePointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setIsOpen(false)
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  }, [isOpen])

  useEffect(() => {
    if (isOpen) optionRefs.current[activeIndex]?.focus()
  }, [activeIndex, isOpen])

  function openAt(index) {
    if (!systems.length) return
    setActiveIndex(Math.max(0, Math.min(index, systems.length - 1)))
    setIsOpen(true)
  }

  function chooseSystem(index) {
    const system = systems[index]
    if (!system) return
    onChange(String(system.id))
    setIsOpen(false)
    triggerRef.current?.focus()
  }

  function handleTriggerKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const initialIndex = isOpen
        ? activeIndex
        : selectedIndex >= 0 ? selectedIndex : 0
      openAt(isOpen
        ? initialIndex + (event.key === 'ArrowDown' ? 1 : -1)
        : initialIndex)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (isOpen) chooseSystem(activeIndex)
      else openAt(selectedIndex >= 0 ? selectedIndex : 0)
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      setIsOpen(false)
    }
  }

  function handleOptionKeyDown(event, index) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openAt(index + (event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      openAt(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      openAt(systems.length - 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setIsOpen(false)
      triggerRef.current?.focus()
    }
  }

  return (
    <div className="booth-system-select-wrap" ref={rootRef}>
      <button
        aria-controls="booth-system-options"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-labelledby="booth-system-select-label booth-system-select-current booth-system-select-current-status"
        className="booth-system-select-trigger"
        disabled={!systems.length}
        id="booth-system-select"
        onClick={() => isOpen ? setIsOpen(false) : openAt(selectedIndex >= 0 ? selectedIndex : 0)}
        onKeyDown={handleTriggerKeyDown}
        ref={triggerRef}
        type="button"
      >
        <span className="booth-system-select-name" id="booth-system-select-current">
          {selectedSystem
            ? <>{t('monitor.booth')} {selectedSystem.booth_no} · {t('monitor.system')} {selectedSystem.system_no}</>
            : t('monitor.noAvailableSystems')}
        </span>
        {selectedSystem ? (
          <span id="booth-system-select-current-status">
            <StatusBadge
              className="booth-system-select-status"
              tone={getStateTone(getSystemState(selectedSystem))}
            >
              {t(`monitor.state.${getSystemState(selectedSystem)}`)}
            </StatusBadge>
          </span>
        ) : null}
        <span aria-hidden="true" className={`booth-system-select-chevron${isOpen ? ' is-open' : ''}`} />
      </button>
      {isOpen ? (
        <div
          className="booth-system-select-menu"
          id="booth-system-options"
          role="listbox"
          aria-label={t('monitor.systemLabel')}
        >
          {systems.map((system, index) => {
            const state = getSystemState(system)
            const isSelected = String(system.id) === value
            return (
              <button
                aria-selected={isSelected}
                className={`booth-system-select-option${isSelected ? ' is-selected' : ''}`}
                key={system.id}
                onClick={() => chooseSystem(index)}
                onKeyDown={(event) => handleOptionKeyDown(event, index)}
                ref={(element) => { optionRefs.current[index] = element }}
                role="option"
                tabIndex={index === activeIndex ? 0 : -1}
                type="button"
              >
                <span className="booth-system-select-name">
                  {t('monitor.booth')} {system.booth_no} · {t('monitor.system')} {system.system_no}
                </span>
                <StatusBadge className="booth-system-option-status" tone={getStateTone(state)}>
                  {t(`monitor.state.${state}`)}
                </StatusBadge>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export default function MonitorHome() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const accessToken = useAuthStore((state) => state.accessToken)
  const [lookupSerial, setLookupSerial] = useState('')
  const [selectedVoter, setSelectedVoter] = useState(null)
  const [selectedSystemId, setSelectedSystemId] = useState('')
  const [systemPendingReset, setSystemPendingReset] = useState(null)
  const [notice, setNotice] = useState('')
  const [monitorSocketConnected, setMonitorSocketConnected] = useState(false)
  const [monitorSocketAuthFailed, setMonitorSocketAuthFailed] = useState(false)
  const monitorSocketConnectedRef = useRef(false)
  const boardRefreshTimerRef = useRef(null)

  const scheduleBoardRefresh = () => {
    if (boardRefreshTimerRef.current) return
    boardRefreshTimerRef.current = window.setTimeout(() => {
      boardRefreshTimerRef.current = null
      queryClient.invalidateQueries({ queryKey: ['monitor', 'board'] })
    }, 100)
  }

  const boardQuery = useQuery({
    queryKey: ['monitor', 'board'],
    queryFn: monitorApi.getBoard,
    refetchInterval: monitorSocketConnected || monitorSocketAuthFailed
      ? false
      : BOARD_RECOVERY_INTERVAL + Math.floor(Math.random() * BOARD_RECOVERY_JITTER),
  })
  const lookupMutation = useMutation({ mutationFn: monitorApi.findVoter })

  useEffect(() => {
    if (!accessToken) return undefined
    let stopped = false
    let attemptCount = 0
    let retryTimerId
    let socket

    const retryDelay = (attempt) => (
      MONITOR_WS_BACKOFF_BASE * (2 ** Math.max(0, attempt - 1))
      + Math.floor(Math.random() * MONITOR_WS_BACKOFF_BASE)
    )

    const connect = async () => {
      if (stopped) return
      attemptCount += 1
      let currentToken = accessToken
      if (isAccessTokenExpiringSoon(currentToken)) {
        try {
          currentToken = await refreshAccessToken()
        } catch {
          if (!stopped) {
            setMonitorSocketConnected(false)
            setMonitorSocketAuthFailed(true)
          }
          return
        }
      }
      if (stopped) return
      socket = monitorApi.connectWebSocket(
        currentToken,
        (message) => {
          if (message.type === 'BOARD_CHANGED') {
            scheduleBoardRefresh()
          }
        },
        (state) => {
          if (state === 'OPEN') return
          if (state === 'AUTHENTICATED') {
            attemptCount = 0
            setMonitorSocketAuthFailed(false)
            monitorSocketConnectedRef.current = true
            setMonitorSocketConnected(true)
            return
          }
          monitorSocketConnectedRef.current = false
          setMonitorSocketConnected(false)
          if (state === 'AUTH_ERROR') {
            setMonitorSocketAuthFailed(true)
            return
          }
          if (!stopped && !retryTimerId && attemptCount < MONITOR_WS_MAX_ATTEMPTS) {
            retryTimerId = window.setTimeout(() => {
              retryTimerId = undefined
              connect()
            }, retryDelay(attemptCount))
          }
        },
      )
    }

    setMonitorSocketAuthFailed(false)
    connect()
    return () => {
      stopped = true
      monitorSocketConnectedRef.current = false
      setMonitorSocketConnected(false)
      if (retryTimerId) window.clearTimeout(retryTimerId)
      socket?.close()
    }
  }, [accessToken, queryClient])

  const assignMutation = useMutation({
    mutationFn: monitorApi.assignVoter,
    onSuccess: (result) => {
      setNotice(t('monitor.assignedSuccess', {
        name: result.name,
        serial: result.serial_no,
        booth: result.booth_no,
        system: result.system_no,
      }))
      setSelectedVoter(null)
      setSelectedSystemId('')
      if (!monitorSocketConnectedRef.current) scheduleBoardRefresh()
    },
    onError: scheduleBoardRefresh,
  })
  const resetMutation = useMutation({
    mutationFn: monitorApi.resetSystem,
    onSuccess: () => {
      setNotice(t('monitor.resetSuccess'))
      setSystemPendingReset(null)
      if (!monitorSocketConnectedRef.current) scheduleBoardRefresh()
    },
    onError: scheduleBoardRefresh,
  })

  useEffect(() => () => {
    if (boardRefreshTimerRef.current) window.clearTimeout(boardRefreshTimerRef.current)
  }, [])

  const booths = boardQuery.data?.booths ?? []
  const lookupVoter = lookupMutation.data?.voter ?? null
  const lookupVoterSystem = lookupVoter
    ? booths.flatMap((booth) => booth.systems.map((system) => ({ ...system, booth_no: booth.booth_no })))
      .find((system) => String(system.current_voter_id ?? system.voter?.id ?? '') === String(lookupVoter.id)
        || String(system.voter?.serial_no ?? '') === String(lookupVoter.serial_no)) ?? null
    : null
  const availableSystems = useMemo(
    () => booths.flatMap((booth) => booth.systems
      .filter((system) => system.is_active && system.status === 'FREE' && !system.current_voter_id)
      .map((system) => ({ ...system, booth_no: booth.booth_no }))),
    [booths],
  )
  useEffect(() => {
    if (!selectedVoter) return
    if (!availableSystems.some((system) => String(system.id) === selectedSystemId)) {
      setSelectedSystemId(availableSystems[0] ? String(availableSystems[0].id) : '')
    }
  }, [availableSystems, selectedSystemId, selectedVoter])

  function selectVoter(voter) {
    setNotice('')
    setSelectedVoter(voter)
    setSelectedSystemId(availableSystems[0] ? String(availableSystems[0].id) : '')
  }

  function handleVoterLookup(event) {
    event.preventDefault()
    const serial = lookupSerial.trim()
    if (!serial) return
    lookupMutation.mutate(serial)
  }

  function handleVoterLookupChange(value) {
    setLookupSerial(value)
    lookupMutation.reset()
  }

  function handleAssign(event) {
    event.preventDefault()
    if (!selectedVoter || !selectedSystemId) return
    assignMutation.mutate({ voter_id: selectedVoter.id, system_id: Number(selectedSystemId) })
  }

  function handleReset(system) {
    resetMutation.reset()
    setNotice('')
    setSystemPendingReset(system)
  }

  function confirmSystemReset() {
    if (!systemPendingReset || resetMutation.isPending) return
    resetMutation.mutate(systemPendingReset.id)
  }

  function closeSystemReset() {
    if (resetMutation.isPending) return
    resetMutation.reset()
    setSystemPendingReset(null)
  }

  return (
    <div className="booth-board-page">
      {boardQuery.isPending ? <section className="booth-operations-card" role="status">{t('monitor.loadingBoard')}</section> : null}
      {boardQuery.isError ? (
        <section className="booth-operations-card booth-operations-error">
          <p className="form-error" role="alert">{boardQuery.error.message}</p>
          <button className="button button-secondary" onClick={() => boardQuery.refetch()} type="button">{t('monitor.retry')}</button>
        </section>
      ) : null}

      {boardQuery.data ? (
        <div className="booth-operations-layout monitor-board-layout">
          <section className="booth-operations-card booth-voter-lookup-card monitor-lookup-card" aria-labelledby="booth-voter-lookup-title">
            <div className="booth-section-heading monitor-section-heading">
              <h2 id="booth-voter-lookup-title">{t('monitor.lookupTitle')}</h2>
            </div>
            <form className="booth-voter-lookup-form monitor-voter-lookup-form" onSubmit={handleVoterLookup}>
              <label className="form-field monitor-serial-field" htmlFor="booth-voter-lookup-serial">
                <span>{t('entry.serialLabel')}</span>
                <span className="voter-search-control">
                  <input
                    autoComplete="off"
                    id="booth-voter-lookup-serial"
                    maxLength={20}
                    onChange={(event) => handleVoterLookupChange(event.target.value)}
                    placeholder={t('entry.serialPlaceholder')}
                    required
                    value={lookupSerial}
                  />
                </span>
              </label>
              <button
                aria-label={lookupMutation.isPending ? t('entry.searching') : t('monitor.lookupSubmit')}
                className="button button-primary voter-search-button monitor-search-button"
                disabled={lookupMutation.isPending || !lookupSerial.trim()}
                type="submit"
              >
                <img alt="" aria-hidden="true" src={searchActionIcon} />
              </button>
            </form>
              {lookupMutation.isError ? <p className="form-error booth-lookup-error" role="alert">{lookupMutation.error.message}</p> : null}
              {notice ? <p className="booth-action-success" role="status">{notice}</p> : null}
              {lookupMutation.data?.voter ? (() => {
                const voter = lookupMutation.data.voter
                const statusTone = voter.status === 'ELIGIBLE' ? 'success' : voter.status === 'VOTED' ? 'neutral' : 'warning'
                const statusLabel = voter.status === 'ELIGIBLE'
                  ? t('entry.readyToEnter')
                  : voter.status === 'ENTERED'
                    ? t('monitor.entered')
                    : voter.status === 'VOTED'
                      ? t('entry.alreadyVoted')
                      : t('entry.atBooth')
                return (
                  <article className="entry-voter-result booth-lookup-result monitor-voter-result" aria-live="polite">
                    <div className="entry-voter-heading">
                      <div className="entry-voter-identity">
                        <h3>{voter.name}</h3>
                        <div className="monitor-voter-serial">
                          <span>{t('entry.serialLabel')}:</span>
                          <strong>{voter.serial_no}</strong>
                        </div>
                        <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                      </div>
                      <VoterPhoto className="monitor-voter-photo" name={voter.name} photo={voter.photo} />
                    </div>
                    <dl className="entry-voter-details">
                      {voter.father_husband_name ? <div><dt>{t('entry.fatherHusbandName')}</dt><dd>{voter.father_husband_name}</dd></div> : null}
                      {voter.age ? <div><dt>{t('entry.age')}</dt><dd>{voter.age}</dd></div> : null}
                      {voter.gender ? <div><dt>{t('entry.gender')}</dt><dd>{voter.gender === 'M' ? t('entry.male') : voter.gender === 'F' ? t('entry.female') : voter.gender}</dd></div> : null}
                      {voter.address ? <div className="entry-address"><dt>{t('entry.address')}</dt><dd>{voter.address}</dd></div> : null}
                    </dl>
                  </article>
                )
              })() : null}
          </section>
          <section className="booth-operations-card booth-systems-card monitor-systems-card" aria-label={t('monitor.systemsTitle')}>
            <div className="monitor-systems-header">
              <h2>{t('monitor.systemsTitle')}</h2>
              <button
                className="button button-secondary monitor-systems-refresh"
                disabled={boardQuery.isFetching}
                onClick={() => boardQuery.refetch()}
                type="button"
              >
                <svg aria-hidden="true" className={boardQuery.isFetching ? 'is-refreshing' : ''} fill="none" viewBox="0 0 20 20">
                  <path d="M16.2 8A6.5 6.5 0 0 0 4.7 5.4L3 7m0 0V3.8M3 7h3.2M3.8 12a6.5 6.5 0 0 0 11.5 2.6L17 13m0 0v3.2M17 13h-3.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" />
                </svg>
                <span>{boardQuery.isFetching ? t('monitor.refreshing') : t('monitor.refreshStatus')}</span>
              </button>
            </div>

            {!booths.some((booth) => booth.systems.length) ? (
              <p className="booth-empty-state">{t('monitor.noSystems')}</p>
            ) : (
              <div className="booth-grid monitor-booth-list">
                {booths.map((booth) => (
                  <section className="booth-group monitor-booth-group" key={booth.id} aria-labelledby={`monitor-booth-${booth.id}-title`}>
                    <h2 id={`monitor-booth-${booth.id}-title`}>{t('monitor.booth')} {booth.booth_no}</h2>
                    <div className="booth-system-grid">
                      {booth.systems.map((system) => {
                        const state = getSystemState(system)
                        return (
                          <article className={`booth-system-card monitor-system-card is-${state}`} key={system.id}>
                            <div className="monitor-system-heading">
                              <strong>{t('monitor.system')} A{system.system_no}</strong>
                              <StatusBadge tone={getStateTone(state)}>{t(`monitor.state.${state}`)}</StatusBadge>
                            </div>
                            {system.voter ? (
                              <div className="monitor-system-voter-row">
                                <div>
                                  <strong>{system.voter.name}</strong>
                                  <small>{t('monitor.voterNumber', { serial: system.voter.serial_no })}</small>
                                </div>
                                {system.status === 'OCCUPIED' ? (
                                  <button
                                    className="button button-secondary booth-reset-button"
                                    disabled={resetMutation.isPending}
                                    onClick={() => handleReset(system)}
                                    type="button"
                                  >
                                    {resetMutation.isPending ? t('monitor.resetting') : t('monitor.resetShort')}
                                  </button>
                                ) : null}
                              </div>
                            ) : (
                              <p className="booth-system-availability">{state === 'free' ? t('monitor.available') : t('monitor.noActiveSession')}</p>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {lookupVoter ? (
              <div className="monitor-assigned-system">
                <div className="monitor-assigned-system-label">
                  <strong>{t('monitor.assignedSystem')}</strong>
                  <span>{t('monitor.voterNumber', { serial: lookupVoter.serial_no })}</span>
                </div>
                <button
                  className="monitor-assigned-system-trigger"
                  disabled={Boolean(lookupVoterSystem) || lookupVoter.status !== 'ENTERED' || !availableSystems.length || assignMutation.isPending}
                  onClick={() => selectVoter(lookupVoter)}
                  type="button"
                >
                  <span>{lookupVoterSystem
                    ? `${t('monitor.system')} A${lookupVoterSystem.system_no} · ${t(`monitor.state.${getSystemState(lookupVoterSystem)}`)}`
                    : lookupVoter.status === 'ENTERED' ? t('monitor.assignSystem') : t('monitor.noAvailableSystems')}
                  </span>
                  <img alt="" aria-hidden="true" src={dropdownChevron} />
                </button>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {selectedVoter ? (
        <div className="booth-dialog-backdrop">
          <section className="booth-assign-dialog" role="dialog" aria-modal="true" aria-labelledby="booth-assign-title">
            <div className="booth-section-heading">
              <div>
                <p className="booth-voter-serial">{selectedVoter.serial_no}</p>
                <h2 id="booth-assign-title">{selectedVoter.name}</h2>
                <p>{t('monitor.chooseSystem')}</p>
              </div>
            </div>
            <form className="booth-assign-form" onSubmit={handleAssign}>
              {assignMutation.isError ? <p className="form-error" role="alert">{assignMutation.error.message}</p> : null}
              <div className="form-field booth-system-select-field">
                <span id="booth-system-select-label">{t('monitor.systemLabel')}</span>
                <VotingSystemSelect
                  systems={availableSystems}
                  value={selectedSystemId}
                  onChange={setSelectedSystemId}
                  t={t}
                />
              </div>
              {!availableSystems.length ? <p className="form-error">{t('monitor.noAvailableSystems')}</p> : null}
              <div className="booth-dialog-actions">
                <button className="button button-secondary" onClick={() => setSelectedVoter(null)} type="button">{t('monitor.cancel')}</button>
                <button className="button button-primary booth-give-access-submit" disabled={!selectedSystemId || assignMutation.isPending} type="submit">
                  {assignMutation.isPending ? t('monitor.assigning') : t('monitor.giveAccess')}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {systemPendingReset ? (
        <div
          className="booth-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSystemReset()
          }}
        >
          <section className="booth-assign-dialog monitor-reset-dialog" role="alertdialog" aria-modal="true" aria-labelledby="monitor-reset-title" aria-describedby="monitor-reset-description">
            <h2 id="monitor-reset-title">{t('monitor.resetTitle')}</h2>
            <p id="monitor-reset-description">
              {t('monitor.resetConfirm', {
                voter: systemPendingReset.voter?.name ?? '',
                system: systemPendingReset.system_no,
              })}
            </p>
            {resetMutation.isError ? <p className="form-error" role="alert">{resetMutation.error.message}</p> : null}
            <div className="booth-dialog-actions">
              <button
                autoFocus
                className="button button-secondary"
                disabled={resetMutation.isPending}
                onClick={closeSystemReset}
                type="button"
              >
                {t('monitor.cancel')}
              </button>
              <button
                className="button button-primary monitor-reset-confirm-button"
                disabled={resetMutation.isPending}
                onClick={confirmSystemReset}
                type="button"
              >
                {resetMutation.isPending ? t('monitor.resetting') : t('monitor.resetButton')}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
