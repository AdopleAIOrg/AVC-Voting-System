const VOTE_SYMBOL = './logos/vote_symbol.png'
const LOGO_IMAGE = './logos/agaram_mahal.jpg'
const FLAG_IMAGE = './logos/avc_flag.jpeg'
const THANK_YOU_IMAGE = './logos/thankyou.avif'
const THANK_YOU_AUDIO = './logos/thankyou_voice.ogg'
const VOTER_IMAGE = './logos/voter.jpg'
let thankYouAudio = null

const positions = [
  {
    name: 'தலைவர்',
    maxChoices: 1,
    candidates: [
      { name: 'கார்த்தி', photoUrl: './logos/demo_photos/Karthi - கார்த்தி.jpg' },
      { name: 'கவின்', photoUrl: './logos/demo_photos/Kavin - கவின்.jpg' },
      { name: 'அஜித் குமார்', photoUrl: './logos/demo_photos/AjithKumar - அஜித் குமார்.jpg' },
      { name: 'ரகுவரன்', photoUrl: './logos/demo_photos/Raghuvaran - ரகுவரன்.jpg' },
      { name: 'ரஜினிகாந்த்', photoUrl: './logos/demo_photos/Rajinikanth - ரஜினிகாந்த்.jpg' },
    ],
  },
  {
    name: 'செயலாளர்',
    maxChoices: 1,
    candidates: [
      { name: 'அதர்வா', photoUrl: './logos/demo_photos/Atharvaa - அதர்வா.jpg' },
      { name: 'பால சரவணன்', photoUrl: './logos/demo_photos/BalaSaravanan - பால சரவணன்.jpg' },
      { name: 'சார்லி', photoUrl: './logos/demo_photos/Charle - சார்லி.jpg' },
      { name: 'தனுஷ்', photoUrl: './logos/demo_photos/Dhanush - தனுஷ்.jpg' },
      { name: 'ஜி.வி. பிரகாஷ்', photoUrl: './logos/demo_photos/G. V. Prakash Kumar - ஜி. வி. பிரகாஷ் குமார்.jpg' },
    ],
  },
  {
    name: 'பொருளாளர்',
    maxChoices: 1,
    candidates: [
      { name: 'கவுண்டமணி', photoUrl: './logos/demo_photos/Goundamani - கவுண்டமணி.jpg' },
      { name: 'ஹரிஷ் கல்யாண்', photoUrl: './logos/demo_photos/HarishKalyan - ஹரிஷ் கல்யாண்.jpg' },
      { name: 'ஜெய்', photoUrl: './logos/demo_photos/Jai - ஜெய்.jpg' },
      { name: 'ஜனகராஜ்', photoUrl: './logos/demo_photos/Janagaraj - ஜனகராஜ்.jpg' },
      { name: 'ஜெயம் ரவி', photoUrl: './logos/demo_photos/jayam-ravi - ஜெயம் ரவி.jpg' },
    ],
  },
  {
    name: 'மகளிர்',
    maxChoices: 5,
    candidates: [
      { name: 'அம்பிகா', photoUrl: './logos/demo_photos/female/Ambika - அம்பிகா.jpg' },
      { name: 'தேவயானி', photoUrl: './logos/demo_photos/female/Devayani - தேவயானி.jpg' },
      { name: 'நதியா', photoUrl: './logos/demo_photos/female/Nadhiya - நதியா.jpg' },
      { name: 'ராதா', photoUrl: './logos/demo_photos/female/Radha - ராதா.jpg' },
      { name: 'ரம்பா', photoUrl: './logos/demo_photos/female/Rambha - ரம்பா.jpg' },
      { name: 'ரேவதி', photoUrl: './logos/demo_photos/female/Revathi - ரேவதி.jpg' },
      { name: 'சாவித்திரி', photoUrl: './logos/demo_photos/female/Savitri - சாவித்திரி.jpg' },
      { name: 'சினேகா', photoUrl: './logos/demo_photos/female/sneha - சினேகா.jpg' },
      { name: 'ஸ்ரீவித்யா', photoUrl: './logos/demo_photos/female/Srividya - ஸ்ரீவித்யா.jpg' },
      { name: 'சுகன்யா', photoUrl: './logos/demo_photos/female/Sukanya - சுகன்யா.jpg' },
      { name: 'ஊர்வசி', photoUrl: './logos/demo_photos/female/Urvashi - ஊர்வசி.jpg' },
    ],
  },
  {
    name: 'அன்னதானப்பட்டி',
    maxChoices: 5,
    candidates: [
      { name: 'ஜீவா', photoUrl: './logos/demo_photos/Jeeva - ஜீவா.jpg' },
      { name: 'காளி வெங்கட்', photoUrl: './logos/demo_photos/KaaliVenkat - காளி வெங்கட்.jpg' },
      { name: 'கிஷோர்', photoUrl: './logos/demo_photos/Kishore - கிஷோர்.jpg' },
      { name: 'கோட்டா சீனிவாச ராவ்', photoUrl: './logos/demo_photos/Kota Srinivasa Rao - கோட்டா சீனிவாச ராவ்.jpg' },
      { name: 'மணிகண்டன்', photoUrl: './logos/demo_photos/Manikandan - மணிகண்டன்.jpg' },
      { name: 'மயில்சாமி', photoUrl: './logos/demo_photos/mayilsamy - மயில்சாமி.jpg' },
      { name: 'ராஜேந்திரன்', photoUrl: './logos/demo_photos/Motta Rajendran - மொட்டை ராஜேந்திரன்.jpg' },
      { name: 'முனீஸ்காந்த்', photoUrl: './logos/demo_photos/Munishkanth - முனீஸ்காந்த்.jpg' },
      { name: 'ஆர்யா', photoUrl: './logos/demo_photos/Arya - ஆர்யா.jpg' },
      { name: 'அசோக் செல்வன்', photoUrl: './logos/demo_photos/Ashok_Selvan - அசோக் செல்வன்.jpg' },
    ],
  },
  {
    name: 'செவ்வாய்பேட்டை',
    maxChoices: 5,
    candidates: [
      { name: 'நாசர்', photoUrl: './logos/demo_photos/Nassar - நாசர்.jpg' },
      { name: 'பாண்டியராஜன்', photoUrl: './logos/demo_photos/Pandiarajan - பாண்டியராஜன்.jpg' },
      { name: 'பசுபதி', photoUrl: './logos/demo_photos/Pasupathy - பசுபதி.jpg' },
      { name: 'பொன்னம்பலம்', photoUrl: './logos/demo_photos/Ponnambalam - பொன்னம்பலம்.jpg' },
      { name: 'பிரபு', photoUrl: './logos/demo_photos/Prabhu - பிரபு.jpg' },
      { name: 'பிரதீப் ரங்கநாதன்', photoUrl: './logos/demo_photos/Pradeep Ranganathan - பிரதீப் ரங்கநாதன்.jpg' },
      { name: 'ராம்கி', photoUrl: './logos/demo_photos/Ramki - ராம்கி.jpg' },
      { name: 'சம்பத் ராஜ்', photoUrl: './logos/demo_photos/Sampath Raj - சம்பத் ராஜ்.jpg' },
      { name: 'அர்ஜுன் தாஸ்', photoUrl: './logos/demo_photos/ArjunDas - அர்ஜுன் தாஸ்.jpg' },
      { name: 'அருண் விஜய்', photoUrl: './logos/demo_photos/ArunVijay - அருண் விஜய்.jpg' },
    ],
  },
  {
    name: 'அரிசிப்பாளையம்',
    maxChoices: 5,
    candidates: [
      { name: 'சந்தானம்', photoUrl: './logos/demo_photos/Santhanam - சந்தானம்.jpg' },
      { name: 'சிலம்பரசன்', photoUrl: './logos/demo_photos/Silambarasan - சிலம்பரசன்.jpg' },
      { name: 'சிவகார்த்திகேயன்', photoUrl: './logos/demo_photos/Sivakarthikeyan - சிவகார்த்திகேயன்.jpg' },
      { name: 'சூரி', photoUrl: './logos/demo_photos/Soori - சூரி.jpg' },
      { name: 'வையாபுரி', photoUrl: './logos/demo_photos/Vaiyapuri - வையாபுரி.jpg' },
      { name: 'விஜய் சேதுபதி', photoUrl: './logos/demo_photos/VijaySethupathi - விஜய் சேதுபதி.jpg' },
      { name: 'விக்ரம்', photoUrl: './logos/demo_photos/Vikram - விக்ரம்.jpg' },
      { name: 'விஷ்ணு விஷால்', photoUrl: './logos/demo_photos/Vishnu-vishal - விஷ்ணு விஷால்.jpg' },
      { name: 'விவேக்', photoUrl: './logos/demo_photos/Vivek - விவேக்.jpg' },
      { name: 'யோகி பாபு', photoUrl: './logos/demo_photos/YogiBabu - யோகி பாபு.jpg' },
    ],
  },
  
].map((position) => ({
  ...position,
  candidates: [...position.candidates].sort((a, b) => a.name.localeCompare(b.name, 'ta', { sensitivity: 'base' })),
}))

const state = {
  positionIndex: 0,
  selectedByPosition: Object.fromEntries(positions.map((position) => [position.name, []])),
  rotation: 0,
  showCompleteDialog: false,
  dialogType: '',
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
  month: 'numeric',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
}).format(new Date())
const totalChoices = positions.reduce((sum, position) => sum + position.maxChoices, 0)

function tamilChoiceWord(count) {
  return ['', 'ஒருவர்', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐவர்'][count] || String(count)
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
  const positionName = position.name.trim()
  if (position.maxChoices === 5) {
    return `${period} ${positionName} தொகுதி`
  }
  return `${period} ${positionName} பதவிக்கு`
}

function getPositionTitleMarkup(position) {
  const title = escapeHtml(getPositionTitle(position))
  const positionLabel = position.maxChoices === 5
    ? `${position.name.trim()} தொகுதி`
    : position.name.trim()
  const escapedPositionLabel = escapeHtml(positionLabel)
  return title.replace(escapedPositionLabel, `<span class="position-name-emphasis">${escapedPositionLabel}</span>`)
}

function getInstruction(position) {
  if (position.maxChoices === 1) return 'எவரேனும் <strong>ஒருவருக்கு</strong> வாக்களிக்கவும்.'
  if (position.maxChoices === 5) return 'எவரேனும் <strong>ஐவருக்கு</strong> வாக்களிக்கவும்.'
  return `எவரேனும் <strong>${tamilChoiceWord(position.maxChoices)}</strong> நபர்களுக்கு வாக்களிக்கவும்.`
}

function renderHeader() {
  return `
    <header class="masthead">
      <img class="masthead-logo" src="${LOGO_IMAGE}" alt="அகரம் மகால்">
      <div class="masthead-copy">
        <h1>அகரம் வெள்ளாஞ் செட்டியார் சங்கம்</h1>
        <p>பதிவு எண் : S. 14/1957 அகரமகால், அன்னதானப்பட்டி, சேலம் - 636 002</p>
        <p>தேர்தல் நாள் : ${electionDate}</p>
      </div>
      <img class="masthead-flag" src="${FLAG_IMAGE}" alt="சங்கக் கொடி">
    </header>
    <section class="voter-strip" aria-label="வாக்காளர் விவரங்கள்">
      <div class="voter-identity">
        <div class="voter-identity-row">
          <span class="voter-identity-label">வாக்காளர் பெயர்</span>
          <span class="voter-identity-colon">:</span>
          <strong>திரு. முருகன் M</strong>
        </div>
        <div class="voter-identity-row">
          <span class="voter-identity-label">வாக்காளர் எண்</span>
          <span class="voter-identity-colon">:</span>
          <strong class="voter-number-badge">3909</strong>
        </div>
      </div>
      <img class="voter-avatar" src="${VOTER_IMAGE}" alt="முருகன் புகைப்படம்">
    </section>
  `
}

function renderCandidate(position, candidate, index) {
  const selected = selectedFor(position).includes(candidate.name)
  const limitReached = selectedFor(position).length >= position.maxChoices
  const disabled = !selected && limitReached
  return `
    <div class="candidate-row${selected ? ' is-selected' : ''}${disabled ? ' is-limit-reached' : ''}"
      data-candidate="${escapeHtml(candidate.name)}" role="row" tabindex="${disabled ? '-1' : '0'}"
      aria-selected="${selected}" aria-disabled="${disabled}">
      <span class="candidate-number" role="cell">${String(index + 1).padStart(2, '0')}</span>
      <strong class="candidate-name" role="cell" title="${escapeHtml(candidate.name)}">${escapeHtml(candidate.name)}</strong>
      <span class="candidate-photo" role="img" aria-label="${escapeHtml(candidate.name)} புகைப்படம்">
        ${candidate.photoUrl
          ? `<img src="${escapeHtml(candidate.photoUrl)}" alt="">`
          : escapeHtml(candidate.name.slice(0, 1))}
      </span>
      <span role="cell">
        <button class="candidate-vote-button${selected ? ' is-selected' : ''}" type="button"
          data-vote="${escapeHtml(candidate.name)}" aria-pressed="${selected}" ${disabled ? 'disabled' : ''}>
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
  app.innerHTML = `
    <main class="demo-screen${state.rotation ? ` rotation-${state.rotation}` : ''}">
      ${renderHeader()}
      <button class="corner-control back-control" type="button" aria-label="முந்தைய பதவிக்குச் செல்லவும்" ${state.positionIndex === 0 ? 'disabled' : ''}></button>
      <button class="corner-control forward-control" type="button" aria-label="அடுத்த பதவிக்குச் செல்லவும்" ${state.positionIndex >= positions.length - 1 || state.submitting || selected.length !== position.maxChoices ? 'disabled' : ''}></button>
      <button class="corner-control rotate-control" type="button" aria-label="திரையைச் சுழற்றவும்"></button>
      <section class="position-area" aria-labelledby="position-title">
        <h2 class="position-title-line" id="position-title">
          <span class="position-heading">${getPositionTitleMarkup(position)}</span>
          <span class="position-instruction">${getInstruction(position)}</span>
        </h2>
        <div class="candidate-table" role="table" aria-label="${escapeHtml(position.name)} வேட்பாளர்கள்">
          <div class="candidate-table-header" role="row">
            <span role="columnheader">வரிசை எண்</span>
            <span role="columnheader">வேட்பாளர்களின் பெயர்</span>
            <span role="columnheader">புகைப்படம்</span>
            <span role="columnheader">வாக்குப்பதிவு</span>
          </div>
          <div class="candidate-row-list" role="rowgroup" style="--candidate-count:${position.candidates.length}">
            ${position.candidates.map((candidate, index) => renderCandidate(position, candidate, index)).join('')}
          </div>
        </div>
      </section>
      <footer class="ballot-footer">
        <div class="ballot-count" aria-live="polite">
          <strong>${selected.length} / ${tamilChoiceWord(position.maxChoices)}</strong>
          <span>இதுவரை தேர்ந்தெடுக்கப்பட்ட நிர்வாக குழு உறுப்பினர்கள் : ${allSelected} / ${totalChoices}</span>
        </div>
        ${state.notice ? `<span class="demo-notice" role="alert">${escapeHtml(state.notice)}</span>` : ''}
      </footer>
    </main>
    ${state.showCompleteDialog ? renderCompleteDialog(position, state.rotation) : ''}
  `

  bindPositionEvents(position)
}

function renderCompleteDialog(position, rotation) {
  const message = state.dialogType === 'limit'
    ? `இந்தப் பதவிக்கு அதிகபட்சம் ${tamilChoiceWord(position.maxChoices)} வேட்பாளர்களை மட்டுமே தேர்ந்தெடுக்கலாம்.`
    : 'இந்தப் பதவிக்கு தேவையான வாக்குகள் தேர்ந்தெடுக்கப்பட்டன.'
  return `
    <div class="modal-backdrop" data-dismiss-modal>
      <section class="modal-card rotation-${rotation}" role="dialog" aria-modal="true" aria-labelledby="complete-title">
        <p id="complete-title">${escapeHtml(message)}</p>
        <button type="button" data-confirm-position><span>அடுத்த பதவிக்கு வாக்களிக்க இங்கே தொடவும்</span><img class="confirm-hand-symbol" src="./logos/hand.webp" alt=""></button>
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
  app.querySelector('.forward-control').addEventListener('click', () => {
    if (
      state.positionIndex >= positions.length - 1
      || state.submitting
      || selectedFor(position).length !== position.maxChoices
    ) return
    state.positionIndex += 1
    state.notice = ''
    renderPositionScreen()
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
      state.dialogType = ''
      renderPositionScreen()
    }
  })
  const modalCard = app.querySelector('.modal-card')
  const confirmButton = app.querySelector('[data-confirm-position]')
  modalCard?.addEventListener('click', (event) => {
    if (event.target.closest('[data-confirm-position]')) return
    confirmPosition()
  })
  confirmButton?.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    confirmPosition()
  })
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
    if (selected.length === position.maxChoices) {
      state.showCompleteDialog = true
      state.dialogType = 'complete'
    }
  } else {
    state.notice = ''
    state.showCompleteDialog = true
    state.dialogType = 'limit'
  }
  renderPositionScreen()
}

function confirmPosition() {
  if (!state.showCompleteDialog || state.submitting) return
  const position = positions[state.positionIndex]
  if (state.dialogType === 'limit') {
    state.showCompleteDialog = false
    state.dialogType = ''
    renderPositionScreen()
    return
  }
  if (selectedFor(position).length !== position.maxChoices) return
  state.showCompleteDialog = false
  state.dialogType = ''
  if (state.positionIndex < positions.length - 1) {
    state.positionIndex += 1
    renderPositionScreen()
    return
  }
  submitDemoBallot()
}

function submitDemoBallot() {
  state.submitting = true
  if (!thankYouAudio) {
    thankYouAudio = new Audio(THANK_YOU_AUDIO)
    thankYouAudio.preload = 'auto'
  }
  thankYouAudio.currentTime = 0
  thankYouAudio.muted = true
  thankYouAudio.loop = true
  thankYouAudio.play().catch((error) => console.error('Demo thank-you audio could not be prepared', error))
  app.innerHTML = `<main class="demo-screen submitting-screen${state.rotation ? ` rotation-${state.rotation}` : ''}" aria-label="வாக்குகள் சமர்ப்பிக்கப்படுகின்றன" aria-busy="true"></main>`
  window.setTimeout(() => {
    state.submitting = false
    app.innerHTML = `
      <main class="demo-screen thank-you-screen${state.rotation ? ` rotation-${state.rotation}` : ''}" aria-live="polite">
        <img src="${THANK_YOU_IMAGE}" alt="">
        <h1>தாங்கள் வாக்களித்தமைக்கு நன்றி</h1>
      </main>
    `
    thankYouAudio.loop = false
    thankYouAudio.currentTime = 0
    thankYouAudio.muted = false
    if (thankYouAudio.paused) {
      thankYouAudio.play().catch((error) => console.error('Demo thank-you audio playback failed', error))
    }
    window.setTimeout(resetDemo, 5000)
  }, 900)
}

function resetDemo() {
  if (thankYouAudio) {
    thankYouAudio.pause()
    thankYouAudio.currentTime = 0
    thankYouAudio.muted = true
    thankYouAudio.loop = false
  }
  state.positionIndex = 0
  state.selectedByPosition = Object.fromEntries(positions.map((position) => [position.name, []]))
  state.showCompleteDialog = false
  state.dialogType = ''
  state.submitting = false
  state.notice = ''
  renderPositionScreen()
}

renderPositionScreen()
