(() => {
const role = new URLSearchParams(location.search).get('role')
let ctx, sfx = true, music = role === 'host' || role === 'spectator', step = 0

function tone(freq, dur = .12, vol = .15, type = 'sine', delay = 0) {
  if (!ctx) return
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + delay
  o.type = type; o.frequency.value = freq
  g.gain.setValueAtTime(.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + .015)
  g.gain.exponentialRampToValueAtTime(.0001, t + dur)
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur)
}
const play = (...a) => sfx && tone(...a)

// фоновая мелодия: тихие «колокольчики»
const notes = [523,659,784,659, 440,523,659,523, 349,440,523,440, 392,494,587,494]
setInterval(() => {
  if (!ctx || !music || document.hidden) return
  tone(notes[step % 16], .9, .025)
  if (step % 4 === 0) tone(notes[step % 16] / 4, 1.8, .03, 'triangle')
  step++
}, 450)

document.addEventListener('pointerdown', e => {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)()
  ctx.resume()
  const el = e.target.closest('.btn, .btn-buzzer, .board-cell-active.clickable')
  if (!el || el.disabled) return
  if (el.matches('.btn-buzzer')) { play(180, .3, .3, 'square'); navigator.vibrate?.(80) }
  else play(700, .07, .12, 'triangle')
  if (el.matches('.btn-buzzer')) return
  const r = el.getBoundingClientRect(), d = Math.max(r.width, r.height), s = document.createElement('span')
  s.className = 'ripple'
  s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`
  el.append(s); setTimeout(() => s.remove(), 600)
}, true)

// кнопки звука
const bar = document.createElement('div'); bar.id = 'sound-bar'
function toggle(label, get, flip) {
  const b = document.createElement('button'); b.className = 'btn btn-sm'
  const draw = () => b.textContent = `${label} ${get() ? 'вкл' : 'выкл'}`
  b.onclick = () => { flip(); draw() }; draw(); bar.append(b)
}
toggle('Музыка', () => music, () => music = !music)
toggle('Звуки', () => sfx, () => sfx = !sfx)
document.body.append(bar)

function confetti() {
  for (let i = 0; i < 90; i++) {
    const c = document.createElement('i'); c.className = 'confetti'
    c.style.cssText = `left:${Math.random() * 100}vw;background:hsl(${Math.random() * 360} 95% 65%);--dx:${Math.random() * 200 - 100}px;animation-duration:${1.5 + Math.random() * 1.5}s`
    document.body.append(c); setTimeout(() => c.remove(), 3200)
  }
}

// следим за тем, что сейчас на экране
const countdown = document.createElement('div'); countdown.id = 'countdown'; document.body.append(countdown)
let end = 0, lastSec = 0, seen = null
function check() {
  const screen = document.querySelector('.screen.active')
  const v = screen?.querySelector('.verdict-text')
  if (v && v !== seen) {
    seen = v
    if (v.textContent.includes('✔')) { confetti(); [523,659,784,1047].forEach((f, i) => play(f, .35, .18, 'triangle', i * .1)) }
    else if (v.textContent.includes('✘')) { screen.classList.add('shake'); setTimeout(() => screen.classList.remove('shake'), 500); play(150, .5, .2, 'sawtooth') }
  }
  const buzzing = screen && (screen.querySelector('#player-buzzer, #host-buzz-timer') || screen.textContent.includes('Кто первый нажмёт?'))
  if (!buzzing) { end = 0; document.body.classList.remove('hurry'); countdown.textContent = ''; return }
  end ||= Date.now() + 15000
  const sec = Math.max(0, Math.ceil((end - Date.now()) / 1000))
  document.body.classList.toggle('hurry', sec <= 5)
  countdown.textContent = sec || 'Время вышло'
  if (sec !== lastSec && sec <= 5 && sec > 0) play(sec <= 2 ? 990 : 760, .15, .2, 'square')
  lastSec = sec
}
setInterval(check, 150)

// снег
const cv = document.createElement('canvas'); cv.id = 'snow'; document.body.append(cv)
const g = cv.getContext('2d')
const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.5 }))
function snow() {
  if (cv.width !== innerWidth || cv.height !== innerHeight) { cv.width = innerWidth; cv.height = innerHeight }
  g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = '#ffffff88'
  for (const f of flakes) {
    f.y = (f.y + f.r * .0004) % 1
    g.beginPath(); g.arc(f.x * cv.width + Math.sin(f.y * 20) * 12, f.y * cv.height, f.r, 0, 7); g.fill()
  }
  requestAnimationFrame(snow)
}
snow()
})()

// если игра не подключилась, говорим об этом вместо пустого экрана
setTimeout(() => {
  if (document.querySelector('.screen.active')) return
  const box = document.createElement('div')
  box.id = 'no-connection'
  box.className = 'card center'
  box.style.margin = '30vh 16px 0'
  box.textContent = 'Нет связи с игрой. Попробуйте другую сеть (Wi-Fi или мобильный интернет), включите или выключите VPN и обновите страницу.'
  document.body.prepend(box)
  const timer = setInterval(() => {
    if (document.querySelector('.screen.active')) { box.remove(); clearInterval(timer) }
  }, 500)
}, 8000)
