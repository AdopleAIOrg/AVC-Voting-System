const VOTE_SYMBOL = '../frontend/src/logo/vote_symbol.png'
const LOGO_IMAGE = '../frontend/src/logo/agaram_mahal.jpg'
const FLAG_IMAGE = '../frontend/src/logo/avc_flag.jpeg'
const THANK_YOU_IMAGE = '../frontend/src/logo/thankyou.avif'

const positions = [
  {
    name: 'தலைவர்',
    maxChoices: 1,
    candidates: ['முருகன்', 'அருண்', 'கார்த்திக்'],
  },
  {
    name: 'செயலாளர்',
    maxChoices: 1,
    candidates: ['சரவணன்', 'கண்ணன்', 'அருணாசலம்', 'பாலாஜி'],
  },
  {
    name: 'பொருளாளர்',
    maxChoices: 1,
    candidates: ['விஜயகுமார்', 'மோகன்', 'ஆனந்த்', 'தனபால்'],
  },
  {
    name: 'பெண்கள் தொகுதி',
    maxChoices: 5,
    candidates: ['ஜெயந்தி', 'அமுதா', 'கலைச்செல்வி', 'தேவி', 'மாலதி', 'விஜயா'],
  },
  {
    name: 'அன்னதானப்பட்டி',
    maxChoices: 5,
    candidates: ['குமார்', 'அன்பழகன்', 'ரவி', 'முரளி', 'சண்முகம்', 'பிரபு'],
  },
  {
    name: 'செவ்வாய்ப்பேட்டை',
    maxChoices: 5,
    candidates: ['சுந்தரி', 'கமலா', 'மீனா', 'லட்சுமி', 'ரேவதி', 'பார்வதி'],
  },
  {
    name: 'அரிசிபாளையம்',
    maxChoices: 5,
    candidates: ['சரவணன்', 'கணேஷ்', 'அருள்', 'பழனிசாமி', 'ரமேஷ்', 'வேலு'],
  },
  
].map((position) => ({
  ...position,
  candidates: [...position.candidates].sort((a, b) => a.localeCompare(b, 'ta', { sensitivity: 'base' })),
}))

const state = {
  positionIndex: 0,
  selectedByPosition: Object.fromEntries(positions.map((position) => [position.name, []])),
  rotation: 0,
  showCompleteDialog: false,
  submitting: false,
  notice: '',
}

const app = document.querySelector('#app')
const currentElectionYear = Number(new Intl.DateTimeFormat('en', {
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
}).format(new Date()))
const electionDate = new Intl.DateTimeFormat('ta-IN', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
}).format(new Date())
const totalChoices = positions.reduce((sum, position) => sum + position.maxChoices, 0)

function tamilChoiceWord(count) {
  return ['', 'ஒரு', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து'][count] || String(count)
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function selectedFor(position) {
  return state.selectedByPosition[position.name]
}

function getPositionTitle(position) {
  const period = `${currentElectionYear}-${currentElectionYear + 3}`
  if (position.maxChoices === 5) {
    return `${period} ${position.name} தொகுதி`
  }
  return `${period} ${position.name} பதவிக்கு`
}

function getInstruction(position) {
  if (position.maxChoices === 5) return 'யவரேனும் <strong>ஐவருக்கு</strong> வாக்களிக்கவும்.'
  const personWord = position.maxChoices === 1 ? 'நபருக்கு' : 'நபர்களுக்கு'
  return `யவரேனும் <strong>${tamilChoiceWord(position.maxChoices)}</strong> ${personWord} வாக்களிக்கவும்.`
}

function renderHeader() {
  return `
    <header class="masthead">
      <img class="masthead-logo" src="${LOGO_IMAGE}" alt="அகரம் மகால்">
      <div class="masthead-copy">
        <h1>அகரம் வெள்ளாஞ்செட்டியார் சங்கம்</h1>
        <p>பதிவு எண் : S. 14/1957 அகரமகால், அன்னதானப்பட்டி, சேலம் - 636 002</p>
        <p>தேர்தல் நாள் : ${electionDate}</p>
      </div>
      <img class="masthead-flag" src="${FLAG_IMAGE}" alt="சங்கக் கொடி">
    </header>
    <section class="voter-strip" aria-label="வாக்காளர் விவரங்கள்">
      <div class="voter-identity">
        <span class="voter-identity-label">வாக்காளர் பெயர் / எண் :</span>
        <strong>முருகன் - 3</strong>
      </div>
      <div class="voter-avatar" role="img" aria-label="முருகன் புகைப்படம்">மு</div>
    </section>
  `
}

function renderCandidate(position, candidate, index) {
  const selected = selectedFor(position).includes(candidate)
  const limitReached = selectedFor(position).length >= position.maxChoices
  const disabled = !selected && limitReached
  return `
    <div class="candidate-row${selected ? ' is-selected' : ''}${disabled ? ' is-limit-reached' : ''}"
      data-candidate="${escapeHtml(candidate)}" role="row" tabindex="${disabled ? '-1' : '0'}"
      aria-selected="${selected}" aria-disabled="${disabled}">
      <span class="candidate-number" role="cell">${String(index + 1).padStart(2, '0')}</span>
      <strong class="candidate-name" role="cell">${escapeHtml(candidate)}</strong>
      <span class="candidate-photo" role="img" aria-label="${escapeHtml(candidate)} புகைப்படம்">${escapeHtml(candidate.slice(0, 1))}</span>
      <span role="cell">
        <button class="candidate-vote-button${selected ? ' is-selected' : ''}" type="button"
          data-vote="${escapeHtml(candidate)}" aria-pressed="${selected}" ${disabled ? 'disabled' : ''}>
          ${selected ? `<span>வாக்குப் பதிவு</span><img src="${VOTE_SYMBOL}" alt="">` : `<img src="${VOTE_SYMBOL}" alt="வாக்களி">`}
        </button>
      </span>
    </div>
  `
}

function renderPositionScreen() {
  const position = positions[state.positionIndex]
  const selected = selectedFor(position)
  const allSelected = Object.values(state.selectedByPosition).reduce((sum, ids) => sum + ids.length, 0)
  const committeeSubheading = position.maxChoices === 5
    ? '<span class="position-category">நிர்வாக குழு உறுப்பினர்கள்</span>'
    : ''

  app.innerHTML = `
    <main class="demo-screen${state.rotation ? ` rotation-${state.rotation}` : ''}">
      ${renderHeader()}
      <button class="corner-control back-control" type="button" aria-label="முந்தைய பதவிக்குச் செல்லவும்" ${state.positionIndex === 0 ? 'disabled' : ''}></button>
      <button class="corner-control rotate-control" type="button" aria-label="திரையைச் சுழற்றவும்"></button>
      <section class="position-area" aria-labelledby="position-title">
        <h2 class="position-heading" id="position-title">${escapeHtml(getPositionTitle(position))}${committeeSubheading}</h2>
        <p class="position-instruction">${getInstruction(position)}</p>
        <div class="candidate-table" role="table" aria-label="${escapeHtml(position.name)} வேட்பாளர்கள்">
          <div class="candidate-table-header" role="row">
            <span role="columnheader">வரிசை எண்</span>
            <span role="columnheader">வேட்பாளர்களின் பெயர்</span>
            <span role="columnheader">புகைப்படம்</span>
            <span role="columnheader">தேர்ந்தெடுக்க</span>
          </div>
          <div class="candidate-row-list" role="rowgroup" style="--candidate-count:${position.candidates.length}">
            ${position.candidates.map((candidate, index) => renderCandidate(position, candidate, index)).join('')}
          </div>
        </div>
      </section>
      <footer class="ballot-footer">
        <div class="ballot-count" aria-live="polite">
          <strong>${selected.length} / ${tamilChoiceWord(position.maxChoices)}</strong>
          <span>இந்தப் பதவியில் தேர்ந்தெடுத்தவை · மொத்தம் ${allSelected} / ${totalChoices}</span>
        </div>
        ${state.notice ? `<span class="demo-notice" role="alert">${escapeHtml(state.notice)}</span>` : ''}
      </footer>
    </main>
    ${state.showCompleteDialog ? renderCompleteDialog(position) : ''}
  `

  bindPositionEvents(position)
}

function renderCompleteDialog(position) {
  return `
    <div class="modal-backdrop" data-dismiss-modal>
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="complete-title">
        <p id="complete-title">இந்தப் பதவிக்கு அதிகபட்சம் ஐந்து வேட்பாளர்களை மட்டுமே தேர்ந்தெடுக்கலாம்.</p>
        <button type="button" data-confirm-position>தேர்ந்தெடுக்கப்பட்டது</button>
      </section>
    </div>
  `
}

function bindPositionEvents(position) {
  app.querySelector('.back-control').addEventListener('click', () => {
    if (state.positionIndex > 0) {
      state.positionIndex -= 1
      state.notice = ''
      renderPositionScreen()
    }
  })
  app.querySelector('.rotate-control').addEventListener('click', () => {
    state.rotation = (state.rotation + 90) % 360
    renderPositionScreen()
  })

  app.querySelectorAll('.candidate-row').forEach((row) => {
    const candidate = row.dataset.candidate
    row.addEventListener('click', () => toggleCandidate(position, candidate))
    row.addEventListener('keydown', (event) => {
      if (event.target !== row) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        toggleCandidate(position, candidate)
      }
    })
  })

  app.querySelectorAll('[data-vote]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      toggleCandidate(position, button.dataset.vote)
    })
  })

  const backdrop = app.querySelector('[data-dismiss-modal]')
  backdrop?.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      state.showCompleteDialog = false
      renderPositionScreen()
    }
  })
  app.querySelector('[data-confirm-position]')?.addEventListener('click', confirmPosition)
}

function toggleCandidate(position, candidate) {
  if (state.showCompleteDialog || state.submitting) return
  const selected = selectedFor(position)
  const index = selected.indexOf(candidate)
  if (index >= 0) {
    selected.splice(index, 1)
    state.notice = ''
  } else if (selected.length < position.maxChoices) {
    selected.push(candidate)
    state.notice = ''
    if (selected.length === position.maxChoices) state.showCompleteDialog = true
  } else {
    state.notice = `இந்தப் பதவிக்கு அதிகபட்சம் ${tamilChoiceWord(position.maxChoices)} வேட்பாளர்களை மட்டுமே தேர்ந்தெடுக்கலாம்.`
  }
  renderPositionScreen()
}

function confirmPosition() {
  const position = positions[state.positionIndex]
  if (selectedFor(position).length !== position.maxChoices) return
  state.showCompleteDialog = false
  if (state.positionIndex < positions.length - 1) {
    state.positionIndex += 1
    renderPositionScreen()
    return
  }
  submitDemoBallot()
}

function submitDemoBallot() {
  state.submitting = true
  app.innerHTML = `<main class="demo-screen submitting-screen${state.rotation ? ` rotation-${state.rotation}` : ''}" aria-label="வாக்குகள் சமர்ப்பிக்கப்படுகின்றன" aria-busy="true"></main>`
  window.setTimeout(() => {
    state.submitting = false
    app.innerHTML = `
      <main class="demo-screen thank-you-screen${state.rotation ? ` rotation-${state.rotation}` : ''}" aria-live="polite">
        <img src="${THANK_YOU_IMAGE}" alt="">
        <h1>வாக்களித்தமைக்கு நன்றி</h1>
      </main>
    `
    window.setTimeout(resetDemo, 5000)
  }, 900)
}

function resetDemo() {
  state.positionIndex = 0
  state.selectedByPosition = Object.fromEntries(positions.map((position) => [position.name, []]))
  state.showCompleteDialog = false
  state.submitting = false
  state.notice = ''
  renderPositionScreen()
}

renderPositionScreen()
