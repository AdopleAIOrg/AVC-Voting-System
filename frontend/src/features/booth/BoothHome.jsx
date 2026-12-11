import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { boothApi } from '../../api/boothApi.js'
import thankYouImage from '../../assets/images/thankyou.avif'
import thankYouVoice from '../../assets/audio/thankyou_voice.ogg'
import voteSymbolImage from '../../assets/images/vote_symbol.png'
import confirmHandImage from './assets/hand.webp'
import BallotHeader from '../../components/ui/BallotHeader.jsx'
import VoterPhoto from '../../components/ui/VoterPhoto.jsx'
import {
  preparePendingAutomaticRetry,
  submitWithIdempotencyCollisionRetry,
} from './submitWithIdempotencyCollisionRetry.js'

const DEVICE_TOKEN_KEY = 'avc-voting-device-token'
const PENDING_BALLOT_KEY = 'avc-voting-pending-ballot'
const SELECTION_DRAFT_KEY = 'avc-voting-selection-draft'
const POLL_JITTER_MS = 2000
const WEBSOCKET_MAX_ATTEMPTS = 5
const SESSION_RECOVERY_MAX_ATTEMPTS = 5
const RECOVERY_BACKOFF_BASE_MS = 1000
const TAMIL_CHOICE_WORDS = ['', 'ஒருவர்', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐவர்']
const TAMIL_NOMINEE_COUNT_WORDS = {
  1: ['ஒருவர்', 'அவரே தேர்ந்தெடுக்கப்பட்டார்'],
  2: ['இருவர்', 'இருவருமே தேர்ந்தெடுக்கப்பட்டனர்'],
  3: ['மூவர்', 'மூவருமே தேர்ந்தெடுக்கப்பட்டனர்'],
  4: ['நால்வர்', 'நால்வருமே தேர்ந்தெடுக்கப்பட்டனர்'],
  5: ['ஐவர்', 'ஐவருமே தேர்ந்தெடுக்கப்பட்டனர்'],
}
const POSITION_BACKGROUND_COLORS = [
  ['தலைவர்', '#8ACFF8'],
  ['செயலாளர்', '#FFDDDD'],
  ['பொருளாளர்', '#FEFAF3'],
  ['அன்னதானப்பட்டி', '#FFF2A5'],
  ['செவ்வப்பேட்டை', '#9EED72'],
  ['அரிசிபாளையம்', '#F2F2F2'],
  ['பெண்கள்', '#FFADEE'],
]

function tamilChoiceWord(count) {
  return TAMIL_CHOICE_WORDS[count] || String(count)
}

function autoSelectionMessage(position) {
  const choiceCount = position.max_choices
  const [countWord, selectedPhrase] = TAMIL_NOMINEE_COUNT_WORDS[choiceCount]
    || [`${choiceCount} பேர்`, `${choiceCount} பேருமே தேர்ந்தெடுக்கப்பட்டனர்`]
  const constituencyName = (position.name_ta || '').trim().replace(/\s*தொகுதி$/u, '')
  return `${constituencyName} தொகுதியில் ${countWord} மட்டும் வேட்பு மனு தாக்கல் செய்ததால் ${selectedPhrase}`
}

function readSavedToken() {
  try {
    return window.localStorage.getItem(DEVICE_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function getInitialRotationAngle() {
  return window.matchMedia?.('(orientation: landscape)')?.matches ? 90 : 0
}

function readPendingBallot() {
  try {
    const stored = window.sessionStorage.getItem(PENDING_BALLOT_KEY)
    if (!stored) return null
    const pending = JSON.parse(stored)
    if (
      typeof pending?.payload?.idempotency_key === 'string'
      && typeof pending.payload.assignment_token === 'string'
      && Array.isArray(pending.payload.selections)
      && Number.isInteger(pending.expectedVoteCount)
      && pending.expectedVoteCount > 0
    ) {
      return {
        ...pending,
        automaticRetryCount: Number.isInteger(pending.automaticRetryCount)
          ? Math.min(1, Math.max(0, pending.automaticRetryCount))
          : 0,
        idempotencyCollisionRetryCount: Number.isInteger(pending.idempotencyCollisionRetryCount)
          ? Math.min(1, Math.max(0, pending.idempotencyCollisionRetryCount))
          : 0,
      }
    }
    window.sessionStorage.removeItem(PENDING_BALLOT_KEY)
  } catch {
    // A malformed or unavailable session entry cannot be used for recovery.
  }
  return null
}

function savePendingBallot(pending) {
  try {
    window.sessionStorage.setItem(PENDING_BALLOT_KEY, JSON.stringify(pending))
    return true
  } catch {
    return false
  }
}

function clearPendingBallot() {
  try {
    window.sessionStorage.removeItem(PENDING_BALLOT_KEY)
  } catch {
    // The in-memory state still prevents a new ballot from replacing this attempt.
  }
}

function readSelectionDraft(assignmentToken, positions) {
  try {
    const stored = window.sessionStorage.getItem(SELECTION_DRAFT_KEY)
    if (!stored) return null
    const draft = JSON.parse(stored)
    if (draft?.assignment_token !== assignmentToken || !Array.isArray(draft.selections)) return null

    const validPositionIds = new Set(positions.map((position) => position.id))
    const allowedCandidates = new Map(
      positions.map((position) => [
        position.id,
        new Set((position.candidates || []).map((candidate) => candidate.id)),
      ]),
    )
    const selections = {}
    for (const selection of draft.selections) {
      if (!validPositionIds.has(Number(selection.position_id)) || !Array.isArray(selection.candidate_ids)) continue
      const position = positions.find((item) => item.id === Number(selection.position_id))
      const validIds = [...new Set(selection.candidate_ids)]
        .filter((candidateId) => allowedCandidates.get(position.id).has(candidateId))
        .slice(0, position.max_choices)
      if (validIds.length) selections[position.id] = validIds
    }

    const maxScreenIndex = Math.max(0, positions.length - 1)
    const screenIndex = Number.isInteger(draft.screen_index)
      ? Math.min(maxScreenIndex, Math.max(0, draft.screen_index))
      : 0
    const lockedPositionIds = Array.isArray(draft.locked_position_ids)
      ? draft.locked_position_ids.map(Number).filter((id) => validPositionIds.has(id))
      : []
    return { selections, screenIndex, lockedPositionIds }
  } catch {
    return null
  }
}

function saveSelectionDraft(assignmentToken, selections, screenIndex, lockedPositionIds) {
  if (!assignmentToken) return
  try {
    window.sessionStorage.setItem(SELECTION_DRAFT_KEY, JSON.stringify({
      assignment_token: assignmentToken,
      selections: Object.entries(selections).map(([positionId, candidateIds]) => ({
        position_id: Number(positionId),
        candidate_ids: candidateIds,
      })),
      screen_index: screenIndex,
      locked_position_ids: [...lockedPositionIds],
    }))
  } catch {
    // Keep the current ballot usable if browser session storage is unavailable.
  }
}

function clearSelectionDraft() {
  try {
    window.sessionStorage.removeItem(SELECTION_DRAFT_KEY)
  } catch {
    // The in-memory selection state can still be cleared.
  }
}

function errorMessage(error) {
  if (error?.code === 'DEVICE_TOKEN_REQUIRED' || error?.code === 'INVALID_DEVICE_TOKEN') {
    return 'This terminal token is invalid. Enter the voting system token again.'
  }
  if (error?.code === 'BALLOT_CONFIGURATION_INVALID') {
    return 'This election is not ready. Ask the administrator to configure the required positions and their vote limits.'
  }
  return error?.message || 'The voting terminal could not reach the server. Retrying…'
}

function selectionPayload(positions, selections) {
  return positions.map((position) => ({
    position_id: position.id,
    candidate_ids: selections[position.id] || [],
  }))
}

function getPositionBackgroundColor(positionName) {
  const matchingColor = POSITION_BACKGROUND_COLORS.find(([name]) => positionName.includes(name))
  return matchingColor?.[1] || '#fff'
}

function BallotCornerControls({
  rotationAngle,
  onRotate,
  onBack,
  onForward,
  backDisabled = false,
  forwardDisabled = false,
}) {
  return (
    <>
      <button
        aria-label="முந்தைய பதவிக்குச் செல்லவும்"
        className="booth-corner-hotspot booth-back-hotspot"
        disabled={backDisabled}
        onClick={onBack}
        type="button"
      />
      <button
        aria-label="அடுத்த பதவிக்குச் செல்லவும்"
        className="booth-corner-hotspot booth-forward-hotspot"
        disabled={forwardDisabled}
        onClick={onForward}
        type="button"
      />
      <button
        aria-label={`திரையைச் சுழற்று ${rotationAngle === 270 ? 360 : rotationAngle + 90}°`}
        className="booth-corner-hotspot booth-rotate-hotspot"
        onClick={onRotate}
        type="button"
      />
    </>
  )
}

function ConfirmationDialog({ title, message, confirmLabel, onConfirm, onDismiss, showHand = false }) {
  return (
    <div
      className="booth-confirmation-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss?.()
      }}
    >
      <section
        className="booth-confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? 'booth-confirmation-title' : undefined}
        aria-label={!title ? message : undefined}
        onClick={(event) => {
          event.stopPropagation()
          if (!event.target.closest('.booth-confirmation-actions')) onConfirm?.()
        }}
      >
        {title ? <h2 id="booth-confirmation-title">{title}</h2> : null}
        <p className="booth-confirmation-message">{message}</p>
        <div className="booth-confirmation-actions">
          <button className="button button-primary" type="button" onClick={onConfirm}>
            <span>{confirmLabel}</span>
            {showHand ? <img className="booth-confirm-hand-symbol" src={confirmHandImage} alt="" /> : null}
          </button>
        </div>
      </section>
    </div>
  )
}

export default function BoothHome() {
  const [deviceToken, setDeviceToken] = useState(readSavedToken)
  const [tokenDraft, setTokenDraft] = useState('')
  const [showTokenSetup, setShowTokenSetup] = useState(!readSavedToken())
  const [terminal, setTerminal] = useState(null)
  const [connectionError, setConnectionError] = useState('')
  const [webSocketConnected, setWebSocketConnected] = useState(false)
  const pollNowRef = useRef(null)
  const [screenIndex, setScreenIndex] = useState(0)
  const [selections, setSelections] = useState({})
  const [submissionKey, setSubmissionKey] = useState('')
  const [pendingSubmission, setPendingSubmission] = useState(readPendingBallot)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [thankYou, setThankYou] = useState(false)
  const thankYouAudioRef = useRef(null)
  const [lockedPositionIds, setLockedPositionIds] = useState(() => new Set())
  const [rotationAngle, setRotationAngle] = useState(getInitialRotationAngle)
  const [limitNotice, setLimitNotice] = useState('')
  const [confirmingPositionComplete, setConfirmingPositionComplete] = useState(false)
  const [autoSelectionNotice, setAutoSelectionNotice] = useState('')
  const pendingRecoveryStartedRef = useRef(false)
  const activeSubmissionRef = useRef(false)

  const positions = terminal?.positions || []
  const currentPosition = positions[screenIndex]
  const currentPositionId = currentPosition?.id
  const currentPositionMaxChoices = currentPosition?.max_choices
  const currentYear = Number(new Intl.DateTimeFormat('en', {
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date()))
  const isCommitteePosition = currentPosition?.max_choices === 5
  const currentPositionName = currentPosition?.name_ta?.trim() || ''
  const committeeHeadingName = currentPositionName.endsWith('தொகுதி')
    ? currentPositionName
    : `${currentPositionName} தொகுதி`
  const currentCandidates = useMemo(
    () => [...(currentPosition?.candidates || [])].sort((a, b) =>
      a.name_ta.localeCompare(b.name_ta, 'ta', { sensitivity: 'base' })),
    [currentPosition],
  )
  const currentCandidateIdsKey = JSON.stringify(currentCandidates.map((candidate) => candidate.id))
  const currentCandidateIds = useMemo(() => JSON.parse(currentCandidateIdsKey), [currentCandidateIdsKey])
  const currentSelection = currentPosition ? (selections[currentPosition.id] || []) : []
  const selectedCount = useMemo(
    () => Object.values(selections).reduce((total, ids) => total + ids.length, 0),
    [selections],
  )

  useEffect(() => {
    if (
      !terminal?.assignment_token
      || currentPositionId == null
      || currentPositionMaxChoices <= 0
      || currentCandidateIds.length !== currentPositionMaxChoices
      || lockedPositionIds.has(currentPositionId)
    ) return

    const candidateIds = currentCandidateIds
    const allCandidatesSelected = candidateIds.every((candidateId) => currentSelection.includes(candidateId))
    const message = autoSelectionMessage({
      max_choices: currentPositionMaxChoices,
      name_ta: currentPositionName,
    })
    if (!allCandidatesSelected || currentSelection.length !== currentPositionMaxChoices) {
      setSelections((previous) => ({
        ...previous,
        [currentPositionId]: candidateIds,
      }))
    }
    setAutoSelectionNotice(message)
    setConfirmingPositionComplete(true)
  }, [
    terminal?.assignment_token,
    currentPositionId,
    currentPositionMaxChoices,
    currentPositionName,
    currentCandidateIds,
    currentSelection,
    lockedPositionIds,
  ])

  const sendPendingSubmission = useCallback(async (pending, prepareAudio = false) => {
    if (!deviceToken || submitting || !pending || activeSubmissionRef.current) return
    activeSubmissionRef.current = true
    pendingRecoveryStartedRef.current = true
    setSubmitting(true)
    setSubmitError('')
    const thankYouAudio = thankYouAudioRef.current
    try {
      if (thankYouAudio && prepareAudio) {
        thankYouAudio.currentTime = 0
        thankYouAudio.muted = true
        thankYouAudio.loop = true
        thankYouAudio.play().catch((error) => console.error('Thank-you audio could not be prepared', error))
      }
      await submitWithIdempotencyCollisionRetry(pending, {
        submit: (current) => boothApi.submitBallot(
          deviceToken,
          current.payload,
          current.expectedVoteCount,
        ),
        persist: savePendingBallot,
        makeKey: () => window.crypto.randomUUID(),
        onRetryPending: (retry) => {
          setPendingSubmission(retry)
          setSubmissionKey(retry.payload.idempotency_key)
        },
      })
      clearPendingBallot()
      clearSelectionDraft()
      setPendingSubmission(null)
      setSubmissionKey('')
      setThankYou(true)
    } catch (error) {
      if (thankYouAudio) {
        thankYouAudio.pause()
        thankYouAudio.currentTime = 0
        thankYouAudio.muted = true
        thankYouAudio.loop = false
      }
      if (error.code === 'STALE_ASSIGNMENT') {
        clearPendingBallot()
        clearSelectionDraft()
        setPendingSubmission(null)
        setSubmissionKey('')
        pendingRecoveryStartedRef.current = false
        setTerminal(null)
        setSelections({})
        setConfirmingPositionComplete(false)
        setAutoSelectionNotice('')
        setSubmitError('The voter assignment changed before the server recorded this ballot. Please wait for the current voter to load.')
      } else {
        if (error.code === 'DEVICE_TOKEN_REQUIRED' || error.code === 'INVALID_DEVICE_TOKEN') {
          setShowTokenSetup(true)
        }
        setSubmitError(`The server did not confirm this ballot. Retry to check the same submission. ${errorMessage(error)}`)
      }
    } finally {
      activeSubmissionRef.current = false
      setSubmitting(false)
    }
  }, [deviceToken, submitting])

  useEffect(() => {
    if (!pendingSubmission || !deviceToken || pendingRecoveryStartedRef.current) return
    const retry = preparePendingAutomaticRetry(pendingSubmission)
    if (!retry) return
    if (!savePendingBallot(retry)) {
      pendingRecoveryStartedRef.current = true
      setSubmitError('The terminal could not safely record its automatic retry. Use the retry button to check the same submission.')
      return
    }
    pendingRecoveryStartedRef.current = true
    setPendingSubmission(retry)
    sendPendingSubmission(retry)
  }, [deviceToken, pendingSubmission, sendPendingSubmission])

  useEffect(() => {
    if (pendingSubmission || thankYou || !terminal?.assignment_token) return
    saveSelectionDraft(terminal.assignment_token, selections, screenIndex, lockedPositionIds)
  }, [terminal?.assignment_token, pendingSubmission, thankYou, selections, screenIndex, lockedPositionIds])

  useEffect(() => {
    try {
      if (deviceToken) window.localStorage.setItem(DEVICE_TOKEN_KEY, deviceToken)
      else window.localStorage.removeItem(DEVICE_TOKEN_KEY)
    } catch {
      // The device token remains available for this page session if storage is blocked.
    }
  }, [deviceToken])

  useEffect(() => {
    const audio = new Audio(thankYouVoice)
    audio.preload = 'auto'
    audio.muted = true
    thankYouAudioRef.current = audio

    return () => {
      audio.pause()
      audio.currentTime = 0
      thankYouAudioRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!deviceToken || thankYou || pendingSubmission) {
      pollNowRef.current = null
      return undefined
    }
    let stopped = false

    const poll = async () => {
      try {
        const response = await boothApi.getSession(deviceToken)
        if (stopped) return false
        setConnectionError('')
        if (response.state === 'BALLOT') {
          setTerminal((previous) => {
            if (previous?.assignment_token !== response.assignment_token) {
              const draft = readSelectionDraft(response.assignment_token, response.positions || [])
              setSelections(draft?.selections || {})
              setScreenIndex(draft?.screenIndex || 0)
              setSubmissionKey('')
              setSubmitError('')
              setLockedPositionIds(new Set(draft?.lockedPositionIds || []))
              setLimitNotice('')
              setConfirmingPositionComplete(false)
              setAutoSelectionNotice('')
            }
            return response
          })
        } else {
          clearSelectionDraft()
          setTerminal(null)
          setSelections({})
          setScreenIndex(0)
          setSubmissionKey('')
          setSubmitError('')
          setLockedPositionIds(new Set())
          setLimitNotice('')
          setConfirmingPositionComplete(false)
          setAutoSelectionNotice('')
        }
        return true
      } catch (error) {
        if (stopped) return false
        setConnectionError(errorMessage(error))
        setTerminal(null)
        if (error.status === 401 || error.code === 'DEVICE_TOKEN_REQUIRED' || error.code === 'INVALID_DEVICE_TOKEN') {
          setDeviceToken('')
          setTokenDraft('')
          setShowTokenSetup(true)
          return false
        }
        return false
      }
    }

    pollNowRef.current = poll
    const timerId = window.setTimeout(poll, Math.floor(Math.random() * POLL_JITTER_MS))
    return () => {
      stopped = true
      pollNowRef.current = null
      window.clearTimeout(timerId)
    }
  }, [deviceToken, thankYou, pendingSubmission])

  useEffect(() => {
    if (!deviceToken) return undefined
    let stopped = false
    let retryTimerId
    let attemptCount = 0
    let recoveryRunning = false
    let socket

    const backoffDelay = (attempt) => (
      RECOVERY_BACKOFF_BASE_MS * (2 ** Math.max(0, attempt - 1))
      + Math.floor(Math.random() * RECOVERY_BACKOFF_BASE_MS)
    )

    const runSessionRecovery = async () => {
      if (stopped || recoveryRunning) return
      recoveryRunning = true

      for (let attempt = 1; attempt <= SESSION_RECOVERY_MAX_ATTEMPTS; attempt += 1) {
        if (stopped) return
        if (attempt > 1) {
          await new Promise((resolve) => window.setTimeout(resolve, backoffDelay(attempt)))
        }
        const recovered = await pollNowRef.current?.()
        if (recovered) {
          recoveryRunning = false
          attemptCount = 0
          connect()
          return
        }
      }

      recoveryRunning = false
      if (!stopped) {
        setWebSocketConnected(false)
        setConnectionError('The voting terminal cannot reach the server. Check the network connection.')
      }
    }

    const connect = () => {
      if (stopped || recoveryRunning) return
      attemptCount += 1
      socket = boothApi.connectWebSocket(
        deviceToken,
        (message) => {
          if (message.type === 'BALLOT_READY' || message.type === 'ASSIGNMENT_INVALIDATED' || message.type === 'BALLOT_SUBMITTED') {
            pollNowRef.current?.()
          }
        },
        (state) => {
          // The transport is open, but the server has not authenticated the
          // device yet. Wait for the CONNECTED message before marking it
          // healthy or starting any recovery attempt.
          if (state === 'OPEN') return
          if (state === 'AUTHENTICATED') {
            attemptCount = 0
            setWebSocketConnected(true)
            return
          }
          setWebSocketConnected(false)
          if (state === 'AUTH_ERROR') {
            setDeviceToken('')
            setTokenDraft('')
            setShowTokenSetup(true)
            setConnectionError('This terminal token is invalid. Enter the voting system token again.')
            return
          }
          if (state === 'REPLACED') {
            setConnectionError('This voting system is already open in another booth window.')
            return
          }
          if (!stopped && !retryTimerId && !recoveryRunning) {
            if (attemptCount >= WEBSOCKET_MAX_ATTEMPTS) {
              runSessionRecovery()
              return
            }
            const delay = backoffDelay(attemptCount)
            retryTimerId = window.setTimeout(() => {
              retryTimerId = undefined
              connect()
            }, delay)
          }
        },
      )
    }

    connect()
    return () => {
      stopped = true
      setWebSocketConnected(false)
      if (retryTimerId) window.clearTimeout(retryTimerId)
      socket?.close()
    }
  }, [deviceToken])

  useEffect(() => {
    const audio = thankYouAudioRef.current
    if (!thankYou || !audio) return undefined

    let frameId = window.requestAnimationFrame(() => {
      frameId = window.requestAnimationFrame(() => {
        if (!document.querySelector('.booth-thank-you')) return
        audio.loop = false
        audio.currentTime = 0
        audio.muted = false
        if (audio.paused) {
          audio.play().catch((error) => console.error('Thank-you audio playback failed', error))
        }
      })
    })

    return () => {
      window.cancelAnimationFrame(frameId)
      audio.pause()
      audio.currentTime = 0
      audio.muted = true
      audio.loop = false
    }
  }, [thankYou])

  useEffect(() => {
    if (!thankYou) return undefined
    const timerId = window.setTimeout(() => {
      setThankYou(false)
      setSelections({})
      setTerminal(null)
      setScreenIndex(0)
      setSubmissionKey('')
      setSubmitError('')
      setLockedPositionIds(new Set())
      setLimitNotice('')
      setConfirmingPositionComplete(false)
      setAutoSelectionNotice('')
    }, 5000)
    return () => window.clearTimeout(timerId)
  }, [thankYou])

  const saveToken = (event) => {
    event.preventDefault()
    const nextToken = tokenDraft.trim()
    if (!nextToken) return
    setDeviceToken(nextToken)
    if (pendingSubmission) pendingRecoveryStartedRef.current = false
    setTokenDraft('')
    setTerminal(null)
    setConnectionError('')
    setShowTokenSetup(false)
  }

  const toggleCandidate = (candidateId) => {
    if (!currentPosition || submitting) return
    if (lockedPositionIds.has(currentPosition.id)) return
    if (!currentSelection.includes(candidateId) && currentSelection.length >= currentPosition.max_choices) {
      setLimitNotice(`இந்தப் பதவிக்கு அதிகபட்சம் ${tamilChoiceWord(currentPosition.max_choices)} வேட்பாளர்களை மட்டுமே தேர்ந்தெடுக்கலாம்.`)
      return
    }
    setLimitNotice('')
    setSelections((previous) => {
      const selected = previous[currentPosition.id] || []
      const nextSelected = selected.includes(candidateId)
        ? selected.filter((id) => id !== candidateId)
        : [...selected, candidateId]
      return { ...previous, [currentPosition.id]: nextSelected }
    })
    if (!currentSelection.includes(candidateId) && currentSelection.length + 1 === currentPosition.max_choices) {
      setConfirmingPositionComplete(true)
    }
    setSubmitError('')
  }

  const navigateBack = () => {
    if (screenIndex <= 0) return
    const previousPosition = positions[screenIndex - 1]
    if (previousPosition) {
      setLockedPositionIds((previous) => {
        const next = new Set(previous)
        next.delete(previousPosition.id)
        return next
      })
    }
    setScreenIndex((index) => Math.max(0, index - 1))
  }

  const navigateForward = () => {
    if (
      !currentPosition
      || submitting
      || screenIndex >= positions.length - 1
      || currentSelection.length !== currentPosition.max_choices
    ) return
    setConfirmingPositionComplete(false)
    setAutoSelectionNotice('')
    setLockedPositionIds((previous) => new Set(previous).add(currentPosition.id))
    setScreenIndex((index) => Math.min(positions.length - 1, index + 1))
  }

  const submitBallot = () => {
    if (submitting || pendingSubmission || activeSubmissionRef.current) return
    const key = submissionKey || window.crypto.randomUUID()
    const payload = {
      idempotency_key: key,
      assignment_token: terminal?.assignment_token,
      selections: selectionPayload(positions, selections),
    }
    const expectedVoteCount = terminal?.election?.ballot_total
    const selectedVoteCount = payload.selections.reduce(
      (total, selection) => total + selection.candidate_ids.length,
      0,
    )
    if (
      typeof payload.assignment_token !== 'string'
      || payload.assignment_token.length < 32
      || !Number.isInteger(expectedVoteCount)
      || expectedVoteCount <= 0
      || selectedVoteCount !== expectedVoteCount
    ) {
      setSubmitError('The ballot is incomplete or the expected vote count is unavailable. No ballot was sent.')
      return
    }
    const pending = {
      payload,
      expectedVoteCount,
      automaticRetryCount: 0,
      idempotencyCollisionRetryCount: 0,
    }
    if (!savePendingBallot(pending)) {
      setSubmitError('This terminal cannot safely save the ballot recovery key. No ballot was sent. Please contact the election administrator.')
      return
    }
    pendingRecoveryStartedRef.current = true
    setPendingSubmission(pending)
    setSubmissionKey(key)
    sendPendingSubmission(pending, true)
  }

  const confirmPositionComplete = () => {
    if (!currentPosition || currentSelection.length !== currentPosition.max_choices) return
    setConfirmingPositionComplete(false)
    setAutoSelectionNotice('')
    if (screenIndex === positions.length - 1) {
      submitBallot()
      return
    }
    setLockedPositionIds((previous) => new Set(previous).add(currentPosition.id))
    setScreenIndex((index) => Math.min(positions.length - 1, index + 1))
  }

  if (thankYou) {
    return (
      <main className={`booth-voting-screen booth-thank-you${rotationAngle ? ` is-rotated rotation-${rotationAngle}` : ''}`} aria-live="polite" onContextMenu={(event) => event.preventDefault()}>
        <img className="booth-thank-you-image" src={thankYouImage} alt="" />
        <h1>தாங்கள் வாக்களித்தமைக்கு நன்றி</h1>
      </main>
    )
  }

  if (submitting) {
    return (
      <main
        aria-label="Submitting ballot"
        aria-busy="true"
        className={`booth-voting-screen booth-submit-pending${rotationAngle ? ` rotation-${rotationAngle}` : ''}`}
        onContextMenu={(event) => event.preventDefault()}
      />
    )
  }

  if (pendingSubmission) {
    return (
      <main className="booth-locked-screen">
        <div className="booth-topline">
          <span className="brand-mark brand-mark--small" aria-hidden="true"><span /></span>
          <span>AVC Election - Ballot confirmation</span>
        </div>
        <section className="booth-locked-content" aria-live="polite">
          <h1>Ballot receipt not confirmed</h1>
          <p>The terminal is keeping this ballot request and its original key. Retry to ask the server for the receipt. Do not start another ballot for this voter.</p>
          {submitError ? <p className="booth-error-banner" role="alert">{submitError}</p> : null}
          {!deviceToken || showTokenSetup ? (
            <form className="booth-token-form" onSubmit={saveToken}>
              <label className="form-field">
                Voting system token
                <input
                  type="password"
                  autoComplete="off"
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                  placeholder="Paste the token created for this system"
                  required
                />
              </label>
              <button className="button button-primary" type="submit">Connect this terminal</button>
            </form>
          ) : (
            <>
              <button className="button button-primary" type="button" onClick={() => sendPendingSubmission(pendingSubmission, true)}>
                Retry ballot confirmation
              </button>
              <button className="booth-token-change" type="button" onClick={() => setShowTokenSetup(true)}>
                Change device token
              </button>
            </>
          )}
        </section>
      </main>
    )
  }

  if (!terminal) {
    return (
      <main className="booth-locked-screen">
        <div className="booth-topline">
          <span className="brand-mark brand-mark--small" aria-hidden="true"><span /></span>
          <span>AVC Election · Voting terminal</span>
        </div>
        <div className="booth-locked-content">
          <span className="booth-wait-icon" aria-hidden="true"><span /></span>
          {/* <p className="booth-language-label">தமிழ்</p> */}
          <h1>Waiting for voter</h1>
          <p>This screen will open when a booth officer assigns a voter.</p>
          <div className="booth-device-status" role="status">
            <span className={`device-status-light${connectionError ? ' is-error' : ''}`} aria-hidden="true" />
            <span>
              {connectionError || (
                deviceToken
                  ? (webSocketConnected ? 'Terminal connected · waiting for assignment' : 'Connecting terminal…')
                  : 'Voting system setup required'
              )}
            </span>
          </div>
          {!deviceToken || showTokenSetup ? (
            <form className="booth-token-form" onSubmit={saveToken}>
              <label className="form-field">
                Voting system token
                <input
                  type="password"
                  autoComplete="off"
                  value={tokenDraft}
                  onChange={(event) => setTokenDraft(event.target.value)}
                  placeholder="Paste the token created for this system"
                  required
                />
              </label>
              <button className="button button-primary" type="submit">Connect this terminal</button>
            </form>
          ) : (
            <button className="booth-token-change" type="button" onClick={() => setShowTokenSetup(true)}>
              Change device token
            </button>
          )}
        </div>
      </main>
    )
  }

  if (!Number.isInteger(terminal?.position_count)
    || terminal.position_count < 1
    || positions.length !== terminal.position_count) {
    return (
      <main className="booth-voting-screen" onContextMenu={(event) => event.preventDefault()}>
        <p className="booth-error-banner">This election's voting positions do not match its configured position count. Please contact the administrator.</p>
      </main>
    )
  }

  return (
    <main className={`booth-voting-screen${rotationAngle ? ` is-rotated rotation-${rotationAngle}` : ''}`} onContextMenu={(event) => event.preventDefault()}>
      <BallotHeader />
      <BallotCornerControls
        rotationAngle={rotationAngle}
        onRotate={() => setRotationAngle((angle) => (angle + 90) % 360)}
        onBack={navigateBack}
        onForward={navigateForward}
        backDisabled={screenIndex === 0}
        forwardDisabled={
          submitting
          || screenIndex >= positions.length - 1
          || currentSelection.length !== currentPosition.max_choices
        }
      />
      <div className="booth-assigned-voter" aria-label="வாக்காளர் விவரங்கள்">
        <div className="booth-assigned-voter-details">
          <div><span>வாக்காளர் பெயர் :</span><strong>{terminal.voter.gender?.toUpperCase().startsWith('F') ? 'திருமதி. ' : terminal.voter.gender?.toUpperCase().startsWith('M') ? 'திரு. ' : ''}{terminal.voter.name}</strong></div>
          <div><span>வாக்காளர் எண் :</span><strong className="booth-voter-serial">{terminal.voter.serial_no}</strong></div>
        </div>
        <VoterPhoto
          className="booth-assigned-voter-photo"
          name={terminal.voter.name}
          photo={terminal.voter.photo}
        />
      </div>

      <section className="booth-position-content" aria-labelledby="booth-position-title">
        <h2 className="booth-position-title-line" id="booth-position-title">
          <span className="booth-position-heading">
            {currentYear}-{currentYear + 3}{' '}
            <strong>{isCommitteePosition ? committeeHeadingName : currentPositionName}</strong>
            {!isCommitteePosition ? ' பதவிக்கு' : ''}
          </span>
          <span className="booth-position-instruction">
            எவரேனும் <strong>{currentPosition.max_choices === 1 ? 'ஒருவருக்கு' : currentPosition.max_choices === 5 ? 'ஐவருக்கு' : `${tamilChoiceWord(currentPosition.max_choices)} நபர்களுக்கு`}</strong> வாக்களிக்கவும்.
          </span>
        </h2>
        <div
          className="booth-candidate-table"
          role="table"
          aria-label={currentPosition.name_ta}
          style={{
            '--candidate-count': currentPosition.candidates.length,
            '--position-background': '#fff',
          }}
        >
          <div className="booth-candidate-table-header" role="row">
            <span role="columnheader">வேட்பாளர் எண்</span>
            <span role="columnheader">வேட்பாளர்களின் பெயர்</span>
            <span role="columnheader">புகைப்படம்</span>
            <span role="columnheader">வாக்குப்பதிவு</span>
          </div>
          <div role="rowgroup">
          {currentCandidates.map((candidate, index) => {
            const isSelected = currentSelection.includes(candidate.id)
            const isAtLimit = currentSelection.length >= currentPosition.max_choices
            return (
              <div
                className={`booth-candidate-table-row${isSelected ? ' is-selected' : ''}${!isSelected && isAtLimit ? ' is-limit-reached' : ''}`}
                key={candidate.id}
                role="row"
                aria-selected={isSelected}
                aria-disabled={submitting || lockedPositionIds.has(currentPosition.id) || (!isSelected && isAtLimit)}
                tabIndex={submitting || lockedPositionIds.has(currentPosition.id) || (!isSelected && isAtLimit) ? -1 : 0}
                onClick={() => toggleCandidate(candidate.id)}
                onKeyDown={(event) => {
                  if (event.currentTarget !== event.target) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    toggleCandidate(candidate.id)
                  }
                }}
              >
                <span className="booth-candidate-number" data-label="வரிசை எண்" role="cell">{String(index + 1).padStart(2, '0')}</span>
                <span className="booth-candidate-row-name" data-label="வேட்பாளர்களின் பெயர்" role="cell">
                  <strong>{candidate.name_ta}</strong>
                </span>
                <span className="booth-candidate-row-photo" data-label="புகைப்படம்" role="cell">
                  {candidate.photo_url
                    ? <img src={candidate.photo_url} alt="" />
                    : <span aria-hidden="true">{candidate.name_ta.slice(0, 1)}</span>}
                </span>
                <span className="booth-candidate-vote-cell" data-label="வாக்களிக்க" role="cell">
                  <button
                    className={`booth-candidate-vote-button${isSelected ? ' is-selected' : ''}`}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={submitting || lockedPositionIds.has(currentPosition.id) || (!isSelected && isAtLimit)}
                    onClick={(event) => {
                      event.stopPropagation()
                      toggleCandidate(candidate.id)
                    }}
                  >
                    {isSelected ? (
                      <>
                        <span>வாக்குப் பதிவு</span>
                        <img className="booth-voted-symbol" src={voteSymbolImage} alt="" />
                      </>
                    ) : <img className="booth-vote-symbol" src={voteSymbolImage} alt="வாக்களி" />}
                  </button>
                </span>
              </div>
            )
          })}
          </div>
        </div>
      </section>

      <footer className="booth-ballot-footer">
        <div className="booth-ballot-count" aria-live="polite">
          <strong>{currentSelection.length} / {tamilChoiceWord(currentPosition.max_choices)}</strong>
          <span>இதுவரை தேர்ந்தெடுக்கப்பட்ட நிர்வாக குழு உறுப்பினர்கள் :{selectedCount} / {terminal.election.ballot_total} தேர்வுகள்</span>
        </div>
      </footer>
      {submitError ? <p className="booth-error-banner" role="alert">{submitError}</p> : null}
      {confirmingPositionComplete ? (
        <ConfirmationDialog
          message={autoSelectionNotice || 'இந்தப் பதவிக்கான தேவையான வாக்குகள் தேர்ந்தெடுக்கப்பட்டன.'}
          confirmLabel={screenIndex === positions.length - 1
            ? 'வாக்குகளைச் சமர்ப்பிக்கவும்'
            : 'அடுத்த பதவிக்கு வாக்களிக்க இங்கே தொடவும்'}
          showHand
          onDismiss={() => {
            if (autoSelectionNotice) return
            setConfirmingPositionComplete(false)
          }}
          onConfirm={confirmPositionComplete}
        />
      ) : null}
      {limitNotice ? (
        <ConfirmationDialog
          title="தேர்வு வரம்பு"
          message={limitNotice}
          confirmLabel="சரி"
          onConfirm={() => setLimitNotice('')}
        />
      ) : null}
    </main>
  )
}
