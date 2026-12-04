import { useEffect, useMemo, useRef, useState } from 'react'

import { boothApi } from '../../api/boothApi.js'
import thankYouImage from '../../assets/images/thankyou.avif'
import thankYouVoice from '../../assets/audio/thankyou_voice.ogg'
import voteSymbolImage from '../../assets/images/vote_symbol.png'
import confirmHandImage from './assets/hand.webp'
import BallotHeader from '../../components/ui/BallotHeader.jsx'
import VoterPhoto from '../../components/ui/VoterPhoto.jsx'

const DEVICE_TOKEN_KEY = 'avc-voting-device-token'
const POLL_INTERVAL_MS = 5000
const POLL_JITTER_MS = 2000
const TAMIL_CHOICE_WORDS = ['', 'ஒரு', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து']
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

function readSavedToken() {
  try {
    return window.localStorage.getItem(DEVICE_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function errorMessage(error) {
  if (error?.code === 'DEVICE_TOKEN_REQUIRED' || error?.code === 'INVALID_DEVICE_TOKEN') {
    return 'This terminal token is invalid. Enter the voting system token again.'
  }
  if (error?.code === 'BALLOT_CONFIGURATION_INVALID') {
    return 'This election is not ready. Ask the administrator to configure seven positions and their vote limits.'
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
        <p>{message}</p>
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
  const [screenIndex, setScreenIndex] = useState(0)
  const [selections, setSelections] = useState({})
  const [submissionKey, setSubmissionKey] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [thankYou, setThankYou] = useState(false)
  const thankYouAudioRef = useRef(null)
  const [lockedPositionIds, setLockedPositionIds] = useState(() => new Set())
  const [rotationAngle, setRotationAngle] = useState(0)
  const [limitNotice, setLimitNotice] = useState('')
  const [confirmingPositionComplete, setConfirmingPositionComplete] = useState(false)

  const positions = terminal?.positions || []
  const currentPosition = positions[screenIndex]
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
  const currentSelection = currentPosition ? (selections[currentPosition.id] || []) : []
  const selectedCount = useMemo(
    () => Object.values(selections).reduce((total, ids) => total + ids.length, 0),
    [selections],
  )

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
    if (!deviceToken || thankYou) return undefined
    let stopped = false
    let timerId

    const nextPollDelay = () => POLL_INTERVAL_MS + Math.floor(Math.random() * POLL_JITTER_MS)

    const poll = async () => {
      try {
        const response = await boothApi.getSession(deviceToken)
        if (stopped) return
        setConnectionError('')
        setTerminal(response.state === 'BALLOT' ? response : null)
        if (response.state !== 'BALLOT') timerId = window.setTimeout(poll, nextPollDelay())
      } catch (error) {
        if (stopped) return
        setConnectionError(errorMessage(error))
        setTerminal(null)
        timerId = window.setTimeout(poll, nextPollDelay())
      }
    }

    timerId = window.setTimeout(poll, Math.floor(Math.random() * POLL_JITTER_MS))
    return () => {
      stopped = true
      window.clearTimeout(timerId)
    }
  }, [deviceToken, thankYou])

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
    }, 5000)
    return () => window.clearTimeout(timerId)
  }, [thankYou])

  const saveToken = (event) => {
    event.preventDefault()
    const nextToken = tokenDraft.trim()
    if (!nextToken) return
    setDeviceToken(nextToken)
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
    setLockedPositionIds((previous) => new Set(previous).add(currentPosition.id))
    setScreenIndex((index) => Math.min(positions.length - 1, index + 1))
  }

  const submitBallot = async () => {
    if (submitting) return
    const key = submissionKey || window.crypto.randomUUID()
    const thankYouAudio = thankYouAudioRef.current
    if (thankYouAudio) {
      thankYouAudio.currentTime = 0
      thankYouAudio.muted = true
      thankYouAudio.loop = true
      thankYouAudio.play().catch((error) => console.error('Thank-you audio could not be prepared', error))
    }
    setSubmissionKey(key)
    setSubmitting(true)
    setSubmitError('')
    try {
      await boothApi.submitBallot(deviceToken, {
        idempotency_key: key,
        selections: selectionPayload(positions, selections),
      })
      setThankYou(true)
    } catch (error) {
      if (thankYouAudio) {
        thankYouAudio.pause()
        thankYouAudio.currentTime = 0
        thankYouAudio.muted = true
        thankYouAudio.loop = false
      }
      setSubmitError(errorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  const confirmPositionComplete = () => {
    if (!currentPosition || currentSelection.length !== currentPosition.max_choices) return
    setConfirmingPositionComplete(false)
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

  if (!terminal) {
    return (
      <main className="booth-locked-screen">
        <div className="booth-topline">
          <span className="brand-mark brand-mark--small" aria-hidden="true"><span /></span>
          <span>AVC Election · Voting terminal</span>
        </div>
        <div className="booth-locked-content">
          <span className="booth-wait-icon" aria-hidden="true"><span /></span>
          <p className="booth-language-label">தமிழ்</p>
          <h1>Waiting for voter</h1>
          <p>This screen will open when a booth officer assigns a voter.</p>
          <div className="booth-device-status" role="status">
            <span className={`device-status-light${connectionError ? ' is-error' : ''}`} aria-hidden="true" />
            <span>{connectionError || (deviceToken ? 'Terminal connected · waiting for assignment' : 'Voting system setup required')}</span>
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

  if (positions.length !== 7) {
    return (
      <main className="booth-voting-screen" onContextMenu={(event) => event.preventDefault()}>
        <p className="booth-error-banner">This election is not configured with seven voting positions. Please contact the administrator.</p>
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
            <span role="columnheader">தேர்ந்தெடுக்க</span>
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
          <span>இந்தப் பதவியில் தேர்ந்தெடுத்தவை · {selectedCount} / {terminal.election.ballot_total} தேர்வுகள்</span>
        </div>
      </footer>
      {submitError ? <p className="booth-error-banner" role="alert">{submitError}</p> : null}
      {confirmingPositionComplete ? (
        <ConfirmationDialog
          message="இந்தப் பதவிக்கான தேவையான வாக்குகள் தேர்ந்தெடுக்கப்பட்டன."
          confirmLabel="தேர்ந்தெடுக்கப்பட்டது"
          showHand
          onDismiss={() => setConfirmingPositionComplete(false)}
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
