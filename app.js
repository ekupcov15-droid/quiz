import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.47.0/+esm'
import { SUPABASE_URL, SUPABASE_ANON_KEY, GAME_ID } from './config.js'

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
const channel = supabase.channel(`quiz:${GAME_ID}`)

const params = new URLSearchParams(location.search)
const role = params.get('role') || 'picker'
let myName = localStorage.getItem('quiz-name') || ''
let isSubscribed = false

let state = {
  phase: 'lobby',
  prevPhase: null,
  players: [],
  scores: {},
  picker: null,
  turnIndex: 0,
  currentQuestion: null,
  activePlayer: null,
  attemptedBy: [],
  usedQuestionIds: [],
  lastResult: null,
  buzzDeadline: 0
}

let questions = []

const $ = id => document.getElementById(id)
const showScreen = id => {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'))
  $(id).classList.add('active')
}
const escape = s => String(s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]))

function broadcast() {
  if (!isSubscribed) return
  channel.send({ type: 'broadcast', event: 'state', payload: state })
}

// ── Подписки ──
channel.on('broadcast', { event: 'state' }, ({ payload }) => {
  if (role === 'host') return
  state = payload
  if (role === 'player') playerRender()
  else if (role === 'spectator') spectatorRender()
})

channel.on('broadcast', { event: 'join' }, ({ payload }) => {
  if (role === 'host') hostHandleJoin(payload.name)
})

channel.on('broadcast', { event: 'pick' }, ({ payload }) => {
  if (role === 'host') hostHandlePick(payload)
})

channel.on('broadcast', { event: 'buzz' }, ({ payload }) => {
  if (role === 'host') hostHandleBuzz(payload)
})

// ── Старт ──
async function boot() {
  await loadQuestions()
  channel.subscribe(status => {
    if (status === 'SUBSCRIBED') {
      isSubscribed = true
      initRole()
    }
  })
}

async function loadQuestions() {
  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .order('points', { ascending: true })
  if (error) {
    console.error('loadQuestions error', error)
    questions = []
    return
  }
  questions = data || []
}

function initRole() {
  if (role === 'picker') {
    showScreen('screen-picker')
  } else if (role === 'host') {
    showScreen('screen-host')
    $('host-btn-leaderboard').addEventListener('click', hostShowLeaderboard)
    $('host-btn-board').addEventListener('click', hostGoBoard)
    hostRender()
  } else if (role === 'player') {
    if (myName) {
      joinAsPlayer(myName)
    } else {
      showScreen('screen-join')
      $('btn-join').addEventListener('click', () => {
        const name = $('player-name').value.trim()
        if (!name) return
        joinAsPlayer(name)
      })
      $('player-name').addEventListener('keydown', e => {
        if (e.key === 'Enter') $('btn-join').click()
      })
    }
  } else if (role === 'spectator') {
    showScreen('screen-spectator')
    spectatorRender()
  }
}

// ══════════════════════════════════════════════════════════
//  ВЕДУЩИЙ
// ══════════════════════════════════════════════════════════
let buzzTimerInterval = null

function hostHandleJoin(name) {
  if (!name) return
  if (state.players.find(p => p.name === name)) {
    broadcast() // игрок обновил страницу — отдаём ему состояние игры
    return
  }
  state.players.push({ name, score: 0 })
  state.scores[name] = 0
  upsertPlayer(name, 0)
  broadcast()
  hostRender()
}

async function upsertPlayer(name, score) {
  const { error } = await supabase
    .from('players')
    .upsert(
      { game_id: GAME_ID, name, score },
      { onConflict: 'game_id,name' }
    )
  if (error) console.error('upsertPlayer', error)
}

async function insertAttempt(questionId, playerName, correct) {
  const { error } = await supabase
    .from('attempts')
    .insert({
      game_id: GAME_ID,
      question_id: questionId,
      player_name: playerName,
      correct
    })
  if (error) console.error('insertAttempt', error)
}

function hostHandlePick({ by, questionId }) {
  if (state.phase !== 'board') return
  if (state.picker !== by) return
  if (state.usedQuestionIds.includes(questionId)) return
  const q = questions.find(q => q.id === questionId)
  if (!q) return

  state.currentQuestion = q
  state.usedQuestionIds.push(questionId)
  state.attemptedBy = []
  state.activePlayer = null
  state.lastResult = null
  state.phase = 'buzzing'
  state.buzzDeadline = Date.now() + 15000
  broadcast()
  hostRender()
}

function hostHandleBuzz({ by }) {
  if (state.phase !== 'buzzing') return
  if (state.attemptedBy.includes(by)) return
  if (!state.players.find(p => p.name === by)) return

  state.activePlayer = by
  state.attemptedBy.push(by)
  state.phase = 'answering'
  insertAttempt(state.currentQuestion.id, by, null)
  broadcast()
  hostRender()
}

function hostCorrect() {
  const q = state.currentQuestion
  const player = state.activePlayer
  state.scores[player] = (state.scores[player] || 0) + q.points
  const p = state.players.find(p => p.name === player)
  if (p) p.score = state.scores[player]
  state.lastResult = { player, correct: true, points: q.points, skipped: false }
  state.phase = 'verdict'
  upsertPlayer(player, state.scores[player])
  updateLastAttempt(q.id, player, true)
  broadcast()
  hostRender()
  setTimeout(hostNextTurn, 2800)
}

function hostWrong() {
  const player = state.activePlayer
  const qId = state.currentQuestion.id
  state.lastResult = { player, correct: false, points: 0, skipped: false }
  state.phase = 'verdict'
  updateLastAttempt(qId, player, false)
  broadcast()
  hostRender()

  setTimeout(() => {
    const remaining = state.players.filter(p => !state.attemptedBy.includes(p.name))
    if (remaining.length > 0) {
      state.activePlayer = null
      state.phase = 'buzzing'
      state.buzzDeadline = Date.now() + 15000
      broadcast()
      hostRender()
    } else {
      hostNextTurn()
    }
  }, 2800)
}

async function updateLastAttempt(questionId, playerName, correct) {
  const { data, error } = await supabase
    .from('attempts')
    .select('id')
    .eq('game_id', GAME_ID)
    .eq('question_id', questionId)
    .eq('player_name', playerName)
    .order('id', { ascending: false })
    .limit(1)
  if (error || !data?.length) return
  await supabase
    .from('attempts')
    .update({ correct })
    .eq('id', data[0].id)
}

function hostSkip() {
  state.lastResult = {
    player: state.activePlayer,
    correct: null,
    points: 0,
    skipped: true
  }
  state.phase = 'verdict'
  broadcast()
  hostRender()
  setTimeout(hostNextTurn, 2800)
}

function hostNextTurn() {
  state.currentQuestion = null
  state.activePlayer = null
  state.attemptedBy = []
  state.lastResult = null
  if (state.players.length > 0) {
    state.turnIndex = (state.turnIndex + 1) % state.players.length
    state.picker = state.players[state.turnIndex].name
  }
  state.phase = 'board'
  broadcast()
  hostRender()
}

function hostStartGame() {
  if (state.players.length === 0) {
    alert('Нет игроков — ждём, пока кто-нибудь зайдёт')
    return
  }
  state.turnIndex = 0
  state.picker = state.players[0].name
  state.usedQuestionIds = []
  state.phase = 'board'
  broadcast()
  hostRender()
}

function hostShowLeaderboard() {
  if (state.phase === 'leaderboard') return
  state.prevPhase = state.phase
  state.phase = 'leaderboard'
  broadcast()
  hostRender()
}

function hostHideLeaderboard() {
  state.phase = state.prevPhase || 'board'
  state.prevPhase = null
  broadcast()
  hostRender()
}

function hostGoBoard() {
  if (state.phase === 'lobby') return
  state.currentQuestion = null
  state.activePlayer = null
  state.attemptedBy = []
  state.lastResult = null
  state.phase = 'board'
  broadcast()
  hostRender()
}

function hostRender() {
  const main = $('host-main')
  if (!main) return

  let html = ''
  switch (state.phase) {
    case 'lobby':       html = hostLobbyHTML(); break
    case 'board':       html = hostBoardHTML(); break
    case 'buzzing':     html = hostBuzzingHTML(); break
    case 'answering':   html = hostAnsweringHTML(); break
    case 'verdict':     html = hostVerdictHTML(); break
    case 'leaderboard': html = hostLeaderboardHTML(); break
  }
  main.innerHTML = html
  attachHostHandlers()
  if (state.phase === 'buzzing') startBuzzTimerDisplay()
  else stopBuzzTimerDisplay()
}

function attachHostHandlers() {
  $('host-btn-start')?.addEventListener('click', hostStartGame)
  $('host-btn-skip')?.addEventListener('click', hostSkip)
  $('host-btn-correct')?.addEventListener('click', hostCorrect)
  $('host-btn-wrong')?.addEventListener('click', hostWrong)
  $('host-btn-skip2')?.addEventListener('click', hostSkip)
  $('host-btn-hide-lb')?.addEventListener('click', hostHideLeaderboard)
}

function hostLobbyHTML() {
  const list = state.players.length
    ? state.players.map(p => `<li>${escape(p.name)}</li>`).join('')
    : '<li class="muted">Пока никого…</li>'
  return `
    <div class="card">
      <h2>Лобби</h2>
      <ul class="players-list">${list}</ul>
      <p class="hint">Игроки заходят по ссылке <code>?role=player</code></p>
      <button id="host-btn-start" class="btn btn-primary btn-lg" style="width:100%">Начать игру</button>
    </div>
  `
}

function hostBoardHTML() {
  return `
    <div class="card">
      <h2>Ход: ${escape(state.picker || '—')}</h2>
      <p class="hint">Игрок выбирает вопрос на своём экране</p>
      ${buildBoardHTML(true)}
    </div>
  `
}

function hostBuzzingHTML() {
  const q = state.currentQuestion
  const log = state.attemptedBy.length
    ? state.attemptedBy.map(n => `<span class="attempt-chip">${escape(n)}</span>`).join('')
    : '<span class="muted">никто ещё не жал</span>'
  return `
    <div class="card">
      <div class="question-meta">
        <span class="chip">${escape(q.topic)}</span>
        <span class="chip">${q.points} очк.</span>
      </div>
      <p class="question-text">${escape(q.text)}</p>
      <p class="answer-reveal">Ответ: <strong>${escape(q.answer)}</strong></p>
      <div class="buzz-status">
        <p>Ждём, кто нажмёт первым…</p>
        <p class="timer" id="host-buzz-timer">15</p>
      </div>
      <div class="attempts-log">${log}</div>
      <div class="actions-row">
        <button id="host-btn-skip" class="btn btn-warn">Пропустить вопрос</button>
      </div>
    </div>
  `
}

function hostAnsweringHTML() {
  const q = state.currentQuestion
  return `
    <div class="card">
      <div class="question-meta">
        <span class="chip">${escape(q.topic)}</span>
        <span class="chip">${q.points} очк.</span>
      </div>
      <p class="question-text">${escape(q.text)}</p>
      <p class="answer-reveal">Ответ: <strong>${escape(q.answer)}</strong></p>
      <p class="who-big">Отвечает: ${escape(state.activePlayer)}</p>
      <div class="actions-row">
        <button id="host-btn-correct" class="btn btn-success btn-lg">✔ Правильно</button>
        <button id="host-btn-wrong" class="btn btn-danger btn-lg">✘ Неправильно</button>
      </div>
      <div class="actions-row">
        <button id="host-btn-skip2" class="btn btn-warn">Пропустить</button>
      </div>
    </div>
  `
}

function hostVerdictHTML() {
  const q = state.currentQuestion
  const r = state.lastResult
  let msg
  if (r.skipped) msg = 'Вопрос пропущен'
  else if (r.correct) msg = `✔ ${escape(r.player)} — правильно! +${r.points}`
  else msg = `✘ ${escape(r.player)} — неправильно`

  return `
    <div class="card">
      <p class="verdict-text">${msg}</p>
      <p class="reveal-answer">Ответ: <strong>${escape(q.answer)}</strong></p>
      ${scoresMiniHTML()}
    </div>
  `
}

function hostLeaderboardHTML() {
  return `
    <div class="card">
      <h2>Рейтинг</h2>
      ${scoresTableHTML()}
      <button id="host-btn-hide-lb" class="btn" style="width:100%;margin-top:16px">Скрыть рейтинг</button>
    </div>
  `
}

function startBuzzTimerDisplay() {
  stopBuzzTimerDisplay()
  buzzTimerInterval = setInterval(() => {
    if (state.phase !== 'buzzing') { stopBuzzTimerDisplay(); return }
    const remaining = Math.max(0, Math.ceil((state.buzzDeadline - Date.now()) / 1000))
    const el = $('host-buzz-timer')
    if (el) el.textContent = remaining
  }, 200)
}

function stopBuzzTimerDisplay() {
  if (buzzTimerInterval) { clearInterval(buzzTimerInterval); buzzTimerInterval = null }
}

// ══════════════════════════════════════════════════════════
//  ИГРОК
// ══════════════════════════════════════════════════════════
let joinRetryInterval = null

function joinAsPlayer(name) {
  myName = name
  localStorage.setItem('quiz-name', name)
  $('player-name-display').textContent = name
  showScreen('screen-player')

  const sendJoin = () => channel.send({
    type: 'broadcast', event: 'join', payload: { name }
  })
  sendJoin()
  joinRetryInterval = setInterval(sendJoin, 2000)
}

function playerPick(questionId) {
  channel.send({
    type: 'broadcast', event: 'pick',
    payload: { by: myName, questionId }
  })
}

function playerBuzz() {
  if (state.phase !== 'buzzing') return
  if (state.attemptedBy.includes(myName)) return
  channel.send({
    type: 'broadcast', event: 'buzz',
    payload: { by: myName }
  })
  const btn = $('player-buzzer')
  if (btn) {
    btn.disabled = true
    btn.textContent = 'ЖДЁМ…'
  }
}

function playerRender() {
  const main = $('player-main')
  if (!main) return

  if (state.players?.find(p => p.name === myName) && joinRetryInterval) {
    clearInterval(joinRetryInterval)
    joinRetryInterval = null
  }

  const pill = $('player-score-pill')
  if (pill) pill.textContent = state.scores?.[myName] ?? 0

  switch (state.phase) {
    case 'lobby':       main.innerHTML = playerLobbyHTML(); break
    case 'board':       main.innerHTML = playerBoardHTML(); attachPlayerBoardHandlers(); break
    case 'buzzing':     main.innerHTML = playerBuzzingHTML(); attachPlayerBuzzHandler(); break
    case 'answering':   main.innerHTML = playerAnsweringHTML(); break
    case 'verdict':     main.innerHTML = playerVerdictHTML(); break
    case 'leaderboard': main.innerHTML = playerLeaderboardHTML(); break
  }
}

function playerLobbyHTML() {
  return `
    <div class="card center">
      <h2>Ты в игре</h2>
      <p class="muted">Ждём, пока ведущий начнёт…</p>
    </div>
  `
}

function playerBoardHTML() {
  const isMyTurn = state.picker === myName
  const hint = isMyTurn
    ? 'Твой ход — выбери вопрос'
    : state.picker
      ? `Выбирает ${escape(state.picker)}`
      : 'Ждём ведущего…'
  return `
    <div class="card">
      <p class="hint">${hint}</p>
      ${buildBoardHTML(false)}
    </div>
  `
}

function playerBuzzingHTML() {
  const q = state.currentQuestion
  const alreadyTried = state.attemptedBy.includes(myName)
  return `
    <div class="card">
      <div class="question-meta">
        <span class="chip">${escape(q.topic)}</span>
        <span class="chip">${q.points} очк.</span>
      </div>
      <p class="question-text">${escape(q.text)}</p>
    </div>
    <button id="player-buzzer" class="btn-buzzer" ${alreadyTried ? 'disabled' : ''}>
      ${alreadyTried ? 'ТЫ УЖЕ ПРОБОВАЛ' : 'ЖМИ!'}
    </button>
    <p class="buzzer-hint">${alreadyTried ? 'Ждём, может, кто-то ещё нажмёт' : 'Кто первый нажал — тот и отвечает'}</p>
  `
}

function playerAnsweringHTML() {
  const isMe = state.activePlayer === myName
  return `
    <div class="card center">
      <p class="who-big">${isMe ? 'ТЫ ОТВЕЧАЕШЬ!' : `Отвечает: ${escape(state.activePlayer)}`}</p>
      <p class="hint">${isMe ? 'Скажи ответ вслух. Ведущий решит.' : 'Слушай ответ'}</p>
    </div>
  `
}

function playerVerdictHTML() {
  const r = state.lastResult
  const q = state.currentQuestion
  let msg
  if (r.skipped) msg = 'Вопрос пропущен'
  else if (r.correct) msg = `✔ ${escape(r.player)} +${r.points}`
  else msg = `✘ ${escape(r.player)} — мимо`

  return `
    <div class="card center">
      <p class="verdict-text">${msg}</p>
      <p class="reveal-answer">Ответ: <strong>${escape(q.answer)}</strong></p>
      ${scoresMiniHTML()}
    </div>
  `
}

function playerLeaderboardHTML() {
  return `
    <div class="card">
      <h2>Рейтинг</h2>
      ${scoresTableHTML()}
    </div>
  `
}

function attachPlayerBoardHandlers() {
  if (state.picker !== myName) return
  document.querySelectorAll('#player-main [data-qid]').forEach(el => {
    el.addEventListener('click', () => {
      playerPick(Number(el.dataset.qid))
    })
  })
}

function attachPlayerBuzzHandler() {
  const btn = $('player-buzzer')
  if (btn && !btn.disabled) {
    btn.addEventListener('click', playerBuzz)
  }
}

// ══════════════════════════════════════════════════════════
//  ЗРИТЕЛЬ
// ══════════════════════════════════════════════════════════
function spectatorRender() {
  const main = $('spectator-main')
  if (!main) return

  let html = ''
  switch (state.phase) {
    case 'lobby':
      html = `<div class="card"><h2>Лобби</h2><ul class="players-list">
        ${state.players.map(p => `<li>${escape(p.name)}</li>`).join('') || '<li class="muted">Пока никого</li>'}
      </ul></div>`
      break
    case 'board':
      html = `<div class="card"><h2>Ход: ${escape(state.picker || '—')}</h2>${buildBoardHTML(true)}</div>`
      break
    case 'buzzing':
      html = `<div class="card">
        <p class="question-text">${escape(state.currentQuestion.text)}</p>
        <p class="hint">Кто первый нажмёт?</p>
        ${scoresMiniHTML()}
      </div>`
      break
    case 'answering':
      html = `<div class="card center">
        <p class="who-big">Отвечает: ${escape(state.activePlayer)}</p>
        <p class="question-text">${escape(state.currentQuestion.text)}</p>
      </div>`
      break
    case 'verdict':
      html = `<div class="card center">
        <p class="verdict-text">${state.lastResult.correct ? '✔ Правильно!' : state.lastResult.skipped ? 'Пропущено' : '✘ Неправильно'}</p>
        <p class="reveal-answer">Ответ: <strong>${escape(state.currentQuestion.answer)}</strong></p>
        ${scoresMiniHTML()}
      </div>`
      break
    case 'leaderboard':
      html = `<div class="card"><h2>Рейтинг</h2>${scoresTableHTML()}</div>`
      break
  }
  main.innerHTML = html
}

// ══════════════════════════════════════════════════════════
//  ОБЩИЕ РЕНДЕРЫ
// ══════════════════════════════════════════════════════════
function buildBoardHTML(readonly) {
  const topics = [...new Set(questions.map(q => q.topic))]
  const points = [...new Set(questions.map(q => q.points))].sort((a, b) => a - b)

  let html = '<div class="board">'
  html += '<div class="board-row board-header"><div class="board-cell board-topic-cell"></div>'
  points.forEach(p => { html += `<div class="board-cell">${p}</div>` })
  html += '</div>'

  topics.forEach(topic => {
    html += `<div class="board-row"><div class="board-cell board-topic-cell">${escape(topic)}</div>`
    points.forEach(p => {
      const q = questions.find(q => q.topic === topic && q.points === p)
      if (!q) {
        html += '<div class="board-cell board-cell-empty">—</div>'
      } else if (state.usedQuestionIds.includes(q.id)) {
        html += '<div class="board-cell board-cell-used">✓</div>'
      } else {
        const clickable = !readonly && state.picker === myName
        html += `<div class="board-cell board-cell-active ${clickable ? 'clickable' : ''}" data-qid="${q.id}">${p}</div>`
      }
    })
    html += '</div>'
  })
  html += '</div>'
  return html
}

function scoresMiniHTML() {
  const entries = Object.entries(state.scores || {})
    .sort((a, b) => b[1] - a[1])
  if (!entries.length) return ''
  return '<div class="scores-mini">' +
    entries.map(([name, score]) =>
      `<span class="score-mini">${escape(name)}: <strong>${score}</strong></span>`
    ).join('') +
    '</div>'
}

function scoresTableHTML() {
  const entries = Object.entries(state.scores || {})
    .sort((a, b) => b[1] - a[1])
  if (!entries.length) return '<p class="muted">Пока никого нет</p>'
  return '<table class="scores-table">' +
    entries.map(([name, score], i) =>
      `<tr><td>${i + 1}</td><td>${escape(name)}</td><td>${score}</td></tr>`
    ).join('') +
    '</table>'
}

// ── Погнали ──
boot()