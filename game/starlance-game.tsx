'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, CircleHelp, Compass, Flame, Fuel, Gauge, Gem, MessageCircle, Mic, Moon, Mountain, Package, Pickaxe, Radio, Rocket, Shield, Sparkles, Sun, Volume2, VolumeX } from 'lucide-react'
import { GameCanvas } from './game-canvas'
import { PLANETS, useGameStore, type PlanetName } from './store'
import { flightInput, surfaceState } from './input'
import { gameAudio } from './audio'

// The cabin, per planet (Will, 2026-11-29): four full cabin images
// with identical panels — only the view through the windows changes,
// and it matches the region you walk on EVA (the /surface-*.jpg
// vistas that back the surface HUD).
const PLANET_VIEWS: Record<PlanetName, string> = {
  'Lyra Prime': '/cabin-lyra.jpg',
  'Kestrel Reach': '/cabin-kestrel.jpg',
  'Vela Drift': '/cabin-vela.jpg',
  'Orison': '/cabin-orison.jpg',
}

type PipLine = { from: 'pip' | 'pilot' | 'sorn'; text: string }

// Pip's voice (Will, 2026-11-29): her lines are spoken aloud with the
// device's built-in text-to-speech — no service, no key, works offline.
// Pip's voice (Will, 2026-11-29): scripted lines are pre-rendered
// in Sarah's voice — the voice from the Swivel presentation — and
// played as clips. Lines outside the book (live AI replies) fall
// back to the device voice until a cloud voice exists.
// Pip has a personality (Will, 2026-11-29): the ship herself — dry
// wit, quietly smug about her hull, fiercely loyal to her Captain —
// and she never greets him the same way twice.
const GREETINGS_ABOARD = [
  'Welcome aboard Captain. Console is green — cargo, fuel and shield are on the board.',
  'Morning Captain. Tanks are holding, shield is charged, and I kept your seat warm.',
  'Captain on the bridge. Everything is green — I ran the checks twice, because I like us alive.',
  'Welcome aboard Captain. The Wayfarer is fueled, sealed, and only mildly judging your last landing.',
  'Ah, there you are. Systems green across the board — shall we go make some money?',
  'Captain. Hull is tight, coffee is theoretical, and the hold is ready to be filled.',
]
const GREETINGS_RETURN = [
  'Welcome back aboard Captain. Console is green — cargo, fuel and shield are on the board.',
  'Back so soon? The hold still has room Captain. Let us fix that.',
  'Welcome back. I kept everything exactly as you left it — including the dust.',
  'The Captain returns. Shield is steady, tanks are ready — where to next?',
]
const VOICE_CLIPS: Record<string, string> = {
  [GREETINGS_ABOARD[0]]: '/voice/greet-1.mp3',
  [GREETINGS_ABOARD[1]]: '/voice/greet-2.mp3',
  [GREETINGS_ABOARD[2]]: '/voice/greet-3.mp3',
  [GREETINGS_ABOARD[3]]: '/voice/greet-4.mp3',
  [GREETINGS_ABOARD[4]]: '/voice/greet-5.mp3',
  [GREETINGS_ABOARD[5]]: '/voice/greet-6.mp3',
  [GREETINGS_RETURN[0]]: '/voice/return-1.mp3',
  [GREETINGS_RETURN[1]]: '/voice/return-2.mp3',
  [GREETINGS_RETURN[2]]: '/voice/return-3.mp3',
  [GREETINGS_RETURN[3]]: '/voice/return-4.mp3',
  'Right here, Captain. Comms are open — ask me anything.': '/voice/call.mp3',
  'Fuel is precious out here. Land at a nearby beacon, then distill four rock into eighteen percent fuel aboard ship.': '/voice/fuel.mp3',
  'Scanning Lyra Prime now. Tap MINE on the surface to uncover rock and crystal deposits.': '/voice/scan-lyra.mp3',
  'Scanning Kestrel Reach now. Tap MINE on the surface to uncover rock and crystal deposits.': '/voice/scan-kestrel.mp3',
  'Scanning Vela Drift now. Tap MINE on the surface to uncover rock and crystal deposits.': '/voice/scan-vela.mp3',
  'Scanning Orison now. Tap MINE on the surface to uncover rock and crystal deposits.': '/voice/scan-orison.mp3',
  'Copy that, pilot. Lyra Prime is on our scope. Keep an eye on your fuel and trust your instincts.': '/voice/scope-lyra.mp3',
  'Copy that, pilot. Kestrel Reach is on our scope. Keep an eye on your fuel and trust your instincts.': '/voice/scope-kestrel.mp3',
  'Copy that, pilot. Vela Drift is on our scope. Keep an eye on your fuel and trust your instincts.': '/voice/scope-vela.mp3',
  'Copy that, pilot. Orison is on our scope. Keep an eye on your fuel and trust your instincts.': '/voice/scope-orison.mp3',
  'Copy that. Blue-glass canyons. Rich in deep-core crystal.': '/voice/note-lyra.mp3',
  'Copy that. Ice fields under an aurora. Crystal forms deep in the fractures.': '/voice/note-kestrel.mp3',
  'Copy that. Golden dunes over a sea of cloud. Easy flying, rich seams.': '/voice/note-vela.mp3',
  'Copy that. Long-range beacon detected near the old colony.': '/voice/note-orison.mp3',
}

let pipClip: HTMLAudioElement | null = null
const cloudVoiceCache = new Map<string, string>()

function playPipAudio(src: string) {
  window.speechSynthesis?.cancel()
  if (pipClip) { pipClip.pause(); pipClip = null }
  pipClip = new Audio(src)
  void pipClip.play().catch(() => {})
}

// Live replies (not in the scripted book) go to the cloud voice —
// ElevenLabs via /api/voice (Sarah for Pip, a deep character voice
// for Sorn) — and only drop to the device voice when no cloud key
// is configured or the call fails.
async function speakPipCloud(text: string, fallback: () => void, voice: 'pip' | 'sorn' = 'pip') {
  try {
    const cacheKey = `${voice}:${text}`
    const cached = cloudVoiceCache.get(cacheKey)
    if (cached) { playPipAudio(cached); return }
    const res = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice }) })
    if (!res.ok) { fallback(); return }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    cloudVoiceCache.set(cacheKey, url)
    playPipAudio(url)
  } catch { fallback() }
}

// Sorn, the native — he speaks too (Will, 2026-11-29): a deep
// ElevenLabs character voice, device voice pitched low as fallback.
function speakSorn(text: string) {
  try {
    const synthSpeak = () => {
      const synth = window.speechSynthesis
      if (!synth) return
      synth.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.pitch = 0.6
      utterance.rate = 0.9
      const voices = synth.getVoices()
      const voice = voices.find((v) => v.lang.startsWith('en') && /male|david|daniel|google uk english male/i.test(v.name)) ?? voices.find((v) => v.lang.startsWith('en'))
      if (voice) utterance.voice = voice
      synth.speak(utterance)
    }
    void speakPipCloud(text, synthSpeak, 'sorn')
  } catch { /* no TTS on this device — the text still shows in chat */ }
}

function speakPip(text: string) {
  try {
    const clip = VOICE_CLIPS[text]
    if (clip) { playPipAudio(clip); return }
    const synthSpeak = () => {
      const synth = window.speechSynthesis
      if (!synth) return
      synth.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.pitch = 1.3
      utterance.rate = 1.03
      const voices = synth.getVoices()
      const voice = voices.find((v) => v.lang.startsWith('en') && /female|zira|samantha|google us english/i.test(v.name)) ?? voices.find((v) => v.lang.startsWith('en'))
      if (voice) utterance.voice = voice
      synth.speak(utterance)
    }
    void speakPipCloud(text, synthSpeak)
  } catch { /* no TTS on this device — the text still shows in chat */ }
}

const planetNotes: Record<PlanetName, string> = {
  'Lyra Prime': 'Blue-glass canyons. Rich in deep-core crystal.',
  'Kestrel Reach': 'Ice fields under an aurora. Crystal forms deep in the fractures.',
  'Vela Drift': 'Golden dunes over a sea of cloud. Easy flying, rich seams.',
  Orison: 'Long-range beacon detected near the old colony.',
}

function Metric({ label, value, unit, tone = 'cyan', icon: Icon }: { label: string; value: string | number; unit?: string; tone?: string; icon: typeof Fuel }) {
  return <div className="metric">
    <div className="metric-head"><Icon size={13} strokeWidth={1.7} /><span>{label}</span></div>
    <div className={`metric-value ${tone}`}>{value}<small>{unit}</small></div>
  </div>
}

function Stick({ side, input, label }: { side: 'left' | 'right'; input: { active: boolean; x: number; y: number }; label?: string }) {
  const zoneRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLDivElement>(null)
  const origin = useRef<{ x: number; y: number; id: number } | null>(null)
  const RADIUS = 52

  const onDown = (event: React.PointerEvent) => {
    event.stopPropagation()
    const zone = zoneRef.current
    if (!zone) return
    const rect = zone.getBoundingClientRect()
    origin.current = { x: event.clientX - rect.left, y: event.clientY - rect.top, id: event.pointerId }
    zone.setPointerCapture(event.pointerId)
    if (baseRef.current) {
      baseRef.current.style.left = `${origin.current.x}px`
      baseRef.current.style.top = `${origin.current.y}px`
      baseRef.current.style.opacity = '1'
    }
    input.active = true
    input.x = 0
    input.y = 0
  }
  const onMove = (event: React.PointerEvent) => {
    if (!origin.current || event.pointerId !== origin.current.id) return
    const rect = zoneRef.current!.getBoundingClientRect()
    let dx = event.clientX - rect.left - origin.current.x
    let dy = event.clientY - rect.top - origin.current.y
    const len = Math.hypot(dx, dy)
    if (len > RADIUS) { dx = (dx / len) * RADIUS; dy = (dy / len) * RADIUS }
    input.x = dx / RADIUS
    input.y = -dy / RADIUS
    if (knobRef.current) knobRef.current.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`
  }
  const onUp = (event: React.PointerEvent) => {
    if (!origin.current || event.pointerId !== origin.current.id) return
    origin.current = null
    input.active = false
    input.x = 0
    input.y = 0
    if (baseRef.current) baseRef.current.style.opacity = ''
    if (knobRef.current) knobRef.current.style.transform = 'translate(-50%, -50%)'
  }
  return <div ref={zoneRef} data-stick={side} className={`stick-zone stick-${side}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={(event) => event.preventDefault()}>
    <div ref={baseRef} className="stick-base"><div ref={knobRef} className="stick-knob" /></div>
    <span className="stick-label">{label ?? (side === 'left' ? 'STICK · MOVE' : 'STICK · TURN + FIRE')}</span>
  </div>
}

export function StarlanceGame() {
  const mode = useGameStore((state) => state.mode)
  const setMode = useGameStore((state) => state.setMode)
  const fuel = useGameStore((state) => state.fuel)
  const shield = useGameStore((state) => state.shield)
  const rock = useGameStore((state) => state.rock)
  const crystal = useGameStore((state) => state.crystal)
  const bombs = useGameStore((state) => state.bombs)
  const holdValue = useGameStore((state) => state.holdValue)
  const rings = useGameStore((state) => state.rings)
  const currentPlanet = useGameStore((state) => state.currentPlanet)
  const distances = useGameStore((state) => state.distances)
  const setFuel = useGameStore((state) => state.setFuel)
  const setDistances = useGameStore((state) => state.setDistances)
  const setCurrentPlanet = useGameStore((state) => state.setCurrentPlanet)
  const addYield = useGameStore((state) => state.addYield)
  const jump = useGameStore((state) => state.jump)
  const distillFuel = useGameStore((state) => state.distillFuel)
  const forgeWeapon = useGameStore((state) => state.forgeWeapon)
  const thawDeployed = useGameStore((state) => state.thawDeployed)
  const setThawDeployed = useGameStore((state) => state.setThawDeployed)
  const [thawVideo, setThawVideo] = useState(false)
  const restart = useGameStore((state) => state.restart)
  const [question, setQuestion] = useState('')
  const [pipLines, setPipLines] = useState<PipLine[]>([{ from: 'pip', text: 'Flight systems nominal. Where should we point this thing?' }])
  // The bottom bar talks to Pip — or to Sorn, once the pilot walks
  // up and says hello (Will, 2026-11-29). Voice comms: the mic
  // transcribes the pilot's speech straight into the same send path.
  const [chatTarget, setChatTarget] = useState<'pip' | 'sorn'>('pip')
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<{ stop: () => void } | null>(null)
  // Mic enable popup (Will, 2026-11-30): browsers only grant the
  // mic from an explicit prompt, so the game asks properly —
  // 'ask' offers the enable button, 'blocked' explains the un-block.
  const [micPrompt, setMicPrompt] = useState<null | 'ask' | 'blocked' | 'chrome' | 'nopopup'>(null)
  const micDismissedRef = useRef(false)
  // Failure diagnostics shown inside the mic popup (per the bug
  // report's split-the-causes test): how fast the refusal came,
  // the permission state after it, and whether the page's own
  // Permissions-Policy allows the mic at all.
  const [micDiag, setMicDiag] = useState('')
  const [linkCopied, setLinkCopied] = useState(false)
  const copyGameLink = () => {
    try {
      void navigator.clipboard?.writeText('https://lumina-swart-six.vercel.app')
      setLinkCopied(true)
    } catch { /* clipboard unavailable */ }
  }
  const [tiltOn, setTiltOn] = useState(false)
  // Title slideshow (Will, 2026-11-29): the inspiration photos, not a
  // single cover image — key art, the Starship reference, the pilot,
  // the drone, Sorn, the harvester at work. Crossfades every 4.5 s.
  const TITLE_SLIDES = ['/inspo/keyart.jpg', '/inspo/starship.jpg', '/inspo/pilot.jpg', '/inspo/drone.jpg', '/inspo/sorn.jpg', '/inspo/harvest.jpg']
  const [slide, setSlide] = useState(0)
  useEffect(() => {
    if (mode !== 'TITLE') return
    const id = window.setInterval(() => setSlide((s) => (s + 1) % TITLE_SLIDES.length), 4500)
    return () => window.clearInterval(id)
  }, [mode])
  const toggleTilt = async () => {
    const next = !tiltOn
    if (next) {
      const doe = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }
      if (typeof doe.requestPermission === 'function') {
        try { await doe.requestPermission() } catch { /* sensor stays silent; drag still steers */ }
      }
    }
    flightInput.tiltOn = next
    setTiltOn(next)
  }
  const [mined, setMined] = useState(false)
  const pointerStart = useRef<number | null>(null)
  const landable = distances[currentPlanet] <= 220

  useEffect(() => {
    if (mode !== 'FLIGHT') return
    const tick = window.setInterval(() => {
      const state = useGameStore.getState()
      const nextFuel = Math.max(0, state.fuel - 0.3)
      state.setFuel(nextFuel)
      const nextDistances = { ...state.distances, [state.currentPlanet]: Math.max(0, state.distances[state.currentPlanet] - 65) }
      state.setDistances(nextDistances)
      if (nextFuel <= 0) state.setMode('STRANDED')
    }, 1000)
    return () => window.clearInterval(tick)
  }, [mode])

  const [muted, setMuted] = useState(false)
  // Soundtrack follows the mode: ship bed inside, wind on the surface
  // (game/audio.ts — all synthesized, no audio files).
  useEffect(() => { gameAudio.setMode(mode) }, [mode])
  // Keyboard controls (science-run fix, 2026-11-29): WASD and the
  // arrow keys drive the left stick — steering in flight, walking on
  // the surface — and Space jumps on the surface. Ignored while
  // typing to Pip, so chatting never walks him around.
  useEffect(() => {
    const keys = new Set<string>()
    const apply = () => {
      const x = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0)
      const y = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0)
      flightInput.stickL.active = x !== 0 || y !== 0
      flightInput.stickL.x = x
      flightInput.stickL.y = y
    }
    const typing = () => {
      const el = document.activeElement
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
    }
    const down = (e: KeyboardEvent) => {
      if (typing()) return
      const k = e.key.toLowerCase()
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault()
      if (k === ' ') {
        if (mode === 'SURFACE') { jump(); window.dispatchEvent(new CustomEvent('starlance:jump')) }
        return
      }
      keys.add(k)
      apply()
    }
    const up = (e: KeyboardEvent) => { keys.delete(e.key.toLowerCase()); apply() }
    const blur = () => { keys.clear(); apply() }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
      keys.clear()
      apply()
    }
  }, [mode, jump])
  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    gameAudio.unlock()
    gameAudio.setMuted(next)
  }

  const [mineHint, setMineHint] = useState('')
  const welcomedRef = useRef(false)
  const greetedOnceRef = useRef(false)
  const shipStageRef = useRef<HTMLDivElement | null>(null)
  // Look-around in the cabin (Will, 2026-11-29): the same drag /
  // pointer look the surface uses, applied to the cabin — the whole
  // stage drifts a little, the world outside the window drifts more,
  // so the window has real depth. Mouse move parallaxes; a drag on
  // the backdrop grabs the view.
  useEffect(() => {
    if (mode !== 'SHIP') return
    const pan = { x: 0, y: 0, tx: 0, ty: 0 }
    let dragging = false
    let lastX = 0
    let lastY = 0
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v))
    const onMove = (event: PointerEvent) => {
      if (dragging) {
        pan.tx = clamp(pan.tx + (event.clientX - lastX) * 0.45, 26)
        pan.ty = clamp(pan.ty + (event.clientY - lastY) * 0.45, 16)
        lastX = event.clientX
        lastY = event.clientY
      } else if (event.pointerType === 'mouse') {
        pan.tx = clamp((event.clientX / window.innerWidth - 0.5) * -22, 26)
        pan.ty = clamp((event.clientY / window.innerHeight - 0.5) * -13, 16)
      }
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('button, input, form, .ship-interior')) return
      dragging = true
      lastX = event.clientX
      lastY = event.clientY
    }
    const onUp = () => { dragging = false }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    let raf = 0
    const step = () => {
      pan.x += (pan.tx - pan.x) * 0.07
      pan.y += (pan.ty - pan.y) * 0.07
      const stage = shipStageRef.current
      if (stage) stage.style.transform = `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))`
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      cancelAnimationFrame(raf)
    }
  }, [mode])
  // Entering the ship: Pip greets the captain out loud (Will,
  // 2026-11-29). The first cabin entry of a run — straight after
  // blastoff — is "Welcome aboard"; only a return (e.g. back from
  // the surface) earns "Welcome back" (Will, 2026-11-29).
  useEffect(() => {
    if (mode === 'TITLE') greetedOnceRef.current = false
    if (mode === 'SHIP' && !welcomedRef.current) {
      welcomedRef.current = true
      const first = !greetedOnceRef.current
      greetedOnceRef.current = true
      const pool = first ? GREETINGS_ABOARD : GREETINGS_RETURN
      const text = pool[Math.floor(Math.random() * pool.length)]
      setPipLines((lines) => [...lines, { from: 'pip', text }])
      speakPip(text)
    }
    if (mode !== 'SHIP') welcomedRef.current = false
  }, [mode])
  // Mining results come back from the 3D scene: a harvested deposit
  // pays out here; a miss reports how far the nearest deposit is.
  useEffect(() => {
    const onMined = (event: Event) => {
      const kind = (event as CustomEvent<'rock' | 'crystal'>).detail
      gameAudio.mine(kind)
      addYield(kind)
      setMined(true)
      setMineHint(kind === 'rock' ? 'ROCK SECURED · +2 ROCK' : 'CRYSTAL SECURED · +1 GEM')
      window.setTimeout(() => setMineHint(''), 2600)
    }
    const onMiss = (event: Event) => {
      gameAudio.mineMiss()
      const dist = (event as CustomEvent<number>).detail
      setMineHint(`NO DEPOSIT IN RANGE · NEAREST ${dist}M`)
      window.setTimeout(() => setMineHint(''), 2600)
    }
    window.addEventListener('starlance:mined', onMined)
    window.addEventListener('starlance:mine-miss', onMiss)
    return () => {
      window.removeEventListener('starlance:mined', onMined)
      window.removeEventListener('starlance:mine-miss', onMiss)
    }
  }, [addYield])

  const setSteering = (value: number) => window.dispatchEvent(new CustomEvent('starlance:steer', { detail: value }))

  const pipSay = (text: string) => {
    setPipLines((lines) => [...lines, { from: 'pip', text }])
    speakPip(text)
  }

  // Thaw, the tethered melt drone (Will, 2026-11-30): deploy plays
  // his deployment video, then she appears over the ice in the 3D
  // scene; recall stows her again. Works from the cab, the surface,
  // a button, or a spoken order.
  const deployThaw = () => {
    const st = useGameStore.getState()
    if (st.thawDeployed) { pipSay('Thaw is already out there, Captain — tether holding, beam hot.'); return }
    if (st.mode !== 'SHIP' && st.mode !== 'SURFACE') { pipSay('Thaw deploys on the ground, Captain — land us first.'); return }
    setThawVideo(true)
  }
  const finishDeploy = () => {
    setThawVideo(false)
    setThawDeployed(true)
    pipSay('Thaw is away, Captain. Tether paying out, beam hot — she will hold over the ice and melt.')
  }
  const recallThaw = () => {
    const st = useGameStore.getState()
    if (!st.thawDeployed) { pipSay('Thaw is already in her bay, Captain.'); return }
    setThawDeployed(false)
    pipSay('Thaw is back in her bay, Captain. Tether reeled in, nozzle cooling.')
  }

  // Voice commands (Will, 2026-11-30): every button is also a
  // spoken order to Pip — hold comm and say "deploy Thaw",
  // "blastoff", "land", "mine" and she works the console like you
  // tapped it. Short orders only (six words max) so ordinary
  // conversation with Pip never fires a switch by accident.
  const runVoiceCommand = (raw: string): boolean => {
    const t = raw.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!t || t.split(' ').length > 6) return false
    const st = useGameStore.getState()
    const m = st.mode
    if (/\bthaw\b/.test(t) && /\b(recall|stow|dock|back|return|home|in)\b/.test(t)) { recallThaw(); return true }
    if (/\bthaw\b/.test(t)) { deployThaw(); return true }
    if (/\b(blast ?off|take ?off|lift ?off|launch|orbit)\b/.test(t)) {
      if (m === 'SHIP') { pipSay('Blastoff, Captain. Hold on to something.'); blastoff() }
      else if (m === 'SURFACE') pipSay('We blast off from the cabin, Captain — come back aboard first.')
      else pipSay('Already flying, Captain.')
      return true
    }
    if (/\b(land|touch ?down)\b/.test(t) || /\bset (us|her) down\b/.test(t)) {
      if (m === 'FLIGHT') {
        if (st.distances[st.currentPlanet] <= 220) { pipSay(`Landing on ${st.currentPlanet}, Captain. Gear down.`); st.setMode('SHIP') }
        else pipSay(`Too far out to land, Captain — she unlocks at 220 km and we are at ${Math.ceil(st.distances[st.currentPlanet])}.`)
      } else pipSay('Nothing to land, Captain — we are not flying.')
      return true
    }
    if (/\b(exit|outside|step out|go out|eva)\b/.test(t)) {
      if (m === 'SHIP') { pipSay('Stepping out, Captain. Mind the ice.'); goSurface() }
      else if (m === 'SURFACE') pipSay('Already outside, Captain.')
      else pipSay('No stepping out mid-flight, Captain.')
      return true
    }
    if (t === 'ship' || (/\bship\b/.test(t) && /\b(return|back|go|board|inside|aboard)\b/.test(t))) {
      if (m === 'SURFACE') { pipSay('Back aboard, Captain.'); st.setMode('SHIP') }
      else if (m === 'SHIP') pipSay('Already aboard, Captain.')
      else pipSay('We are flying, Captain — land first.')
      return true
    }
    if (/\b(mine|mining|dig|drill|extract)\b/.test(t)) {
      if (m === 'SURFACE') window.dispatchEvent(new CustomEvent('starlance:mine'))
      else pipSay('Nothing to mine from in here, Captain — that is surface work.')
      return true
    }
    if (/\b(jump|hop)\b/.test(t)) {
      if (m === 'SURFACE') { st.jump(); window.dispatchEvent(new CustomEvent('starlance:jump')) }
      else pipSay('Jumping is an outside activity, Captain.')
      return true
    }
    if (/\bdistill\b/.test(t) || /\bmake fuel\b/.test(t) || /\brefuel\b/.test(t)) {
      if (m !== 'SHIP') pipSay('The still is aboard ship, Captain.')
      else if (st.rock < 4) pipSay('Distilling takes four rock, Captain — the hold is short.')
      else if (st.fuel >= 100) pipSay('Tanks are already full, Captain.')
      else { gameAudio.distill(); st.distillFuel(); pipSay('Distilling, Captain — four rock in, eighteen percent up.') }
      return true
    }
    if (/\bforge\b/.test(t) || /\bmake (a )?(bomb|weapon)\b/.test(t)) {
      if (m !== 'SHIP') pipSay('The forge is aboard ship, Captain.')
      else if (st.crystal < 2) pipSay('Forging takes two crystal, Captain.')
      else { gameAudio.forge(); st.forgeWeapon(); pipSay('Forged, Captain — one more bomb on the rack.') }
      return true
    }
    if (/\bscan\b/.test(t)) { pipSay(`Scanning ${st.currentPlanet} now. Tap MINE on the surface to uncover rock and crystal deposits.`); return true }
    const planetHit = PLANETS.find((p) => t.includes(p.split(' ')[0].toLowerCase()))
    if (planetHit && m === 'FLIGHT') { st.setCurrentPlanet(planetHit); pipSay(`Copy that, pilot. ${planetHit} is on our scope. Keep an eye on your fuel and trust your instincts.`); return true }
    if (/\bsorn\b/.test(t) && m === 'SURFACE') { void talkToSorn(); return true }
    if (t === 'pip' || /\bcall pip\b/.test(t)) { pipSay('Right here, Captain. Comms are open — ask me anything.'); return true }
    return false
  }

  const sendMessage = async (override?: string) => {
    const text = (override ?? question).trim()
    if (!text) return
    setPipLines((lines) => [...lines, { from: 'pilot', text }])
    setQuestion('')
    // Spoken orders are worked before either mind sees the message:
    // Pip executes them; while talking to Sorn, "Pip" hands the bar
    // back to her.
    if (chatTarget === 'sorn') {
      const t = text.toLowerCase()
      if (t.split(/\s+/).length <= 5 && /\bpip\b/.test(t)) {
        setChatTarget('pip')
        pipSay('Pip here, Captain. Comms are yours.')
        return
      }
    } else if (runVoiceCommand(text)) return
    if (chatTarget === 'sorn') {
      try {
        const response = await fetch('/api/sorn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, planet: currentPlanet, telemetry: { fuel: Math.ceil(fuel), rock, crystal, holdValue }, history: pipLines.filter((l) => l.from !== 'pip').slice(-6) }) })
        const data = await response.json()
        setPipLines((lines) => [...lines, { from: 'sorn', text: data.reply }])
        speakSorn(data.reply as string)
      } catch {
        const reply = 'The wind takes my words, sky-miner. Again.'
        setPipLines((lines) => [...lines, { from: 'sorn', text: reply }])
        speakSorn(reply)
      }
      return
    }
    try {
      const response = await fetch('/api/pip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, planet: currentPlanet, mode, telemetry: { fuel: Math.ceil(fuel), shield, rock, crystal, holdValue, rings, distanceKm: distances[currentPlanet] }, history: pipLines.slice(-6) }) })
      const data = await response.json()
      setPipLines((lines) => [...lines, { from: 'pip', text: data.reply }])
      speakPip(data.reply as string)
    } catch {
      const reply = `Copy that. ${planetNotes[currentPlanet]}`
      setPipLines((lines) => [...lines, { from: 'pip', text: reply }])
      speakPip(reply)
    }
  }

  // Walk-up talk with Sorn (Will, 2026-11-29): he keeps by the ship,
  // so the pilot has to be near him — Pip relays the brush-off when
  // he's too far away to hear.
  const talkToSorn = async () => {
    const d = Math.hypot(surfaceState.pilotX - surfaceState.sornX, surfaceState.pilotZ - surfaceState.sornZ)
    if (d > 14) {
      const text = 'Sorn is too far to hear you, Captain — he keeps by the ship.'
      setPipLines((lines) => [...lines, { from: 'pip', text }])
      speakPip(text)
      return
    }
    setChatTarget('sorn')
    try {
      const response = await fetch('/api/sorn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: '', planet: currentPlanet, telemetry: { fuel: Math.ceil(fuel), rock, crystal, holdValue }, history: [] }) })
      const data = await response.json()
      setPipLines((lines) => [...lines, { from: 'sorn', text: data.reply }])
      speakSorn(data.reply as string)
    } catch { /* Sorn stays silent; the pilot can still type to him */ }
  }

  // Hold-to-talk comms (Will, 2026-11-30: press-and-hold, not
  // tap-to-start — the tap version felt broken when it stopped on
  // its own). The mic records only while the comm button is held;
  // releasing it sends whatever was heard to Pip or Sorn.
  const enableMic = async () => {
    // This call is what summons the browser's own permission popup
    // (Will, 2026-11-30) — when the browser has one to give.
    if (!navigator.mediaDevices?.getUserMedia) { setMicPrompt('chrome'); return }
    const t0 = performance.now()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      try { localStorage.setItem('lumina-mic-ok', '1') } catch { /* private mode */ }
      setMicPrompt(null)
      const text = 'Comms are open, Captain. Hold the mic button and talk to me.'
      setPipLines((lines) => [...lines, { from: 'pip', text }])
      speakPip(text)
    } catch (e) {
      // A refusal in a real browser is a block; a missing-API style
      // error means this browser can't do voice at all. The tell for
      // an in-app browser (Will, 2026-11-30: unblocked, still no
      // popup): it refuses instantly and the permission state is
      // STILL 'prompt' — no popup was ever shown to decide on.
      const name = (e as { name?: string })?.name ?? ''
      if (name !== 'NotAllowedError') { setMicPrompt('chrome'); return }
      let state = ''
      try { state = (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state } catch { /* ignore */ }
      const policy = (document as Document & { featurePolicy?: { allowsFeature: (f: string) => boolean } }).featurePolicy?.allowsFeature('microphone')
      setMicDiag(`${name} in ${Math.round(performance.now() - t0)} ms · permission ${state || '?'} · policy allows mic: ${policy === undefined ? '?' : String(policy)} · ${navigator.userAgent.slice(0, 90)}`)
      setMicPrompt(state === 'denied' ? 'blocked' : 'nopopup')
    }
  }

  const startComms = async () => {
    if (listening) return
    // Environment check first: speech recognition only exists in
    // Chrome proper — in-app browsers and Samsung Internet can't
    // hear at all, and no permission popup will ever come there.
    // ('; wv)' in the UA is an Android WebView — an app's browser.)
    if (/; wv\)/.test(navigator.userAgent)) { setMicPrompt('chrome'); return }
    const hasSR = 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
    if (!hasSR) { setMicPrompt('chrome'); return }
    // Permission gate: if the mic was never granted, don't fumble
    // into recognition — put the enable popup up instead.
    let micOk = false
    try { micOk = localStorage.getItem('lumina-mic-ok') === '1' } catch { /* ignore */ }
    if (!micOk && !micDismissedRef.current) {
      try {
        const perm = await navigator.permissions.query({ name: 'microphone' as PermissionName })
        if (perm.state === 'denied') { setMicPrompt('blocked'); return }
        if (perm.state === 'prompt') { setMicPrompt('ask'); return }
        if (perm.state === 'granted') micOk = true
      } catch { /* permissions API unavailable — let recognition try */ }
    }
    type Recog = { lang: string; interimResults: boolean; maxAlternatives: number; onresult: ((e: { results: { transcript: string }[][] }) => void) | null; onerror: ((e: { error?: string }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void }
    const w = window as unknown as { SpeechRecognition?: new () => Recog; webkitSpeechRecognition?: new () => Recog }
    const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!SR) { setMicPrompt('chrome'); return }
    const rec = new SR()
    recognitionRef.current = rec
    rec.lang = 'en-US'
    rec.interimResults = false
    rec.maxAlternatives = 1
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? ''
      if (transcript) void sendMessage(transcript)
    }
    rec.onerror = (e) => {
      setListening(false)
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') setMicPrompt('blocked')
    }
    rec.onend = () => setListening(false)
    setListening(true)
    try { rec.start() } catch { setListening(false) }
  }
  const stopComms = () => {
    if (!listening) return
    try { recognitionRef.current?.stop() } catch { /* already stopped */ }
  }

  // Leaving the surface ends the conversation with Sorn — the bar
  // is Pip's again.
  useEffect(() => { if (mode !== 'SURFACE') setChatTarget('pip') }, [mode])

  // The initial launch plays the blastoff video first, then hands
  // over to the flight / rings challenge (Will, 2026-11-29) — the
  // LAUNCH mode already ends into FLIGHT when the video finishes.
  const startFlight = () => setMode('LAUNCH')
  const goSurface = () => setMode('SURFACE')
  const blastoff = () => setMode('LAUNCH')

  return <main className={`game-shell mode-${mode.toLowerCase()}`} onPointerDown={(event) => { pointerStart.current = event.clientX; gameAudio.unlock() }} onPointerMove={(event) => {
    if (pointerStart.current === null || mode !== 'FLIGHT') return
    const delta = Math.max(-1, Math.min(1, (event.clientX - pointerStart.current) / 110))
    setSteering(delta)
    if (Math.abs(event.clientX - pointerStart.current) > 20) {
      const state = useGameStore.getState()
      const updated = { ...state.distances, [state.currentPlanet]: Math.max(0, state.distances[state.currentPlanet] - 0.35) }
      state.setDistances(updated)
    }
  }} onPointerUp={() => { pointerStart.current = null; setSteering(0) }} onPointerCancel={() => { pointerStart.current = null; setSteering(0) }}>
    {mode !== 'TITLE' && mode !== 'STRANDED' && <GameCanvas />}

    {mode === 'TITLE' && <section className="title-screen">
      {TITLE_SLIDES.map((src, i) => <div key={src} className={`title-art ${i === slide ? 'active' : ''}`} style={{ backgroundImage: `url(${src})` }} role="img" aria-label="Starlance inspiration artwork" />)}
      <div className="title-shade" />
      <div className="title-vignette" />
      <div className="title-top"><span className="signal"><i /> LONG-RANGE TRANSMISSION</span><span className="build-code">FIELD LOG · 07.24</span></div>
      <div className="title-copy">
        <span className="eyebrow"><span /> A FRONTIER BEYOND THE MAP</span>
        <h1>STAR<span>LANCE</span></h1>
        <p>One ship. Four uncharted worlds.<br />A long way home.</p>
      </div>
      <div className="title-bottom">
        <div className="mission-stamp"><span>MISSION 01</span><strong>THE OUTER REACH</strong><small>DEEP-SPACE MINING EXPEDITION</small></div>
        <button className="primary-button launch-button" onClick={startFlight}><span>Launch mission</span><Rocket size={19} /></button>
        <span className="title-footer">TOUCH TO STEER <b>·</b> EXPLORE TO SURVIVE</span>
      </div>
    </section>}

    {mode === 'FLIGHT' && <>
      <header className="flight-header">
        <div className="brand-chip"><span className="brand-mark">S</span><div><strong>STARLANCE</strong><small>FLIGHT DECK <i /> LIVE</small></div></div>
        <button className={`tilt-toggle ${tiltOn ? 'on' : ''}`} onClick={toggleTilt} aria-pressed={tiltOn}><Compass size={14} /><span>TILT</span><strong>{tiltOn ? 'ON' : 'OFF'}</strong></button>
        <button className="icon-button help-button" aria-label="Mission briefing" onClick={() => document.querySelector<HTMLInputElement>('.pip-bar input')?.focus()}><CircleHelp size={19} /></button>
      </header>
      <div className="flight-status">
        <div className="status-card fuel-card"><div className="status-top"><span><Fuel size={14} /> FUEL RESERVE</span><strong className={fuel < 25 ? 'critical' : ''}>{Math.ceil(fuel)}<small>%</small></strong></div><div className="gauge-track"><i className={fuel < 25 ? 'critical-fill' : ''} style={{ width: `${fuel}%` }} /></div><small className="gauge-foot">{fuel < 25 ? 'LOW RESERVE · LAND IMMEDIATELY' : 'EST. RANGE 2,480 KM'}</small></div>
        <div className="status-card shield-card"><div className="status-top"><span><Shield size={14} /> SHIELD</span><strong>{shield}<small>%</small></strong></div><div className="gauge-track shield-track"><i style={{ width: `${shield}%` }} /></div><small className="gauge-foot">HULL INTEGRITY GOOD</small></div>
      </div>
      <div className="hold-chip"><Package size={14} /><span>HOLD VALUE</span><strong>¢{holdValue.toLocaleString()}</strong><span className="rings-count">RINGS {rings}</span></div>
      <div className="planet-chips" aria-label="Planet destinations">
        {PLANETS.map((planet, index) => <button key={planet} className={`planet-chip ${currentPlanet === planet ? 'selected' : ''}`} onClick={() => setCurrentPlanet(planet)}>
          <span className={`planet-dot planet-${index}`} />
          <span className="chip-name">{planet.split(' ')[0].toUpperCase()}</span>
          <span className="chip-dist">{Math.ceil(distances[planet]).toLocaleString()} KM</span>
        </button>)}
      </div>
      {fuel < 25 && <div className="fuel-warning"><span className="warning-dot" /> CRITICAL RESERVE — FIND A LANDING SITE</div>}
      <div className="flight-bottom">
        {landable ? <button className="land-button" onClick={() => setMode('SHIP')}><span>LAND</span><small>{currentPlanet} · SITE IN RANGE</small><ArrowDown size={22} /></button> : <div className="land-tracker"><span>APPROACHING {currentPlanet.toUpperCase()}</span><div className="land-track"><i style={{ width: `${Math.min(100, Math.max(2, (1 - distances[currentPlanet] / 2300) * 100))}%` }} /></div><small>{Math.ceil(distances[currentPlanet]).toLocaleString()} KM TO GO · LAND UNLOCKS AT 220 KM · RINGS CLOSE IT FASTER</small></div>}
      </div>
      <Stick side="left" input={flightInput.stickL} />
      <Stick side="right" input={flightInput.stickR} />
    </>}

    {mode === 'SURFACE' && <>
      <header className="flight-header surface-header"><div className="brand-chip"><span className="brand-mark">S</span><div><strong>{currentPlanet.toUpperCase()}</strong><small>SURFACE EXPEDITION <i /> LIVE</small></div></div><div className="day-chip"><Moon size={15} /><span>NIGHT SIDE</span><strong>PERMANENT</strong></div></header>
      <div className="surface-status"><Metric label="FUEL" value={Math.ceil(fuel)} unit="%" icon={Fuel} /><Metric label="SHIELD" value={shield} unit="%" icon={Shield} /><Metric label="ROCK" value={rock} icon={Mountain} /><Metric label="CRYSTAL" value={crystal} icon={Gem} /></div>
      <div className="surface-landmark"><span className="eyebrow"><span /> UNKNOWN TERRAIN</span><h2>THE GLASS<br />CANYON</h2><p>{mineHint || (mined ? 'Fresh deposits exposed. Pip is scanning for more.' : 'A mineral seam glows beneath the fractured ice.')}</p><span className="scan-line" /></div>
      <div className="surface-bottom">
        <div className="action-grid"><button className="action-button" onClick={() => { jump(); setMined(false); window.dispatchEvent(new CustomEvent('starlance:jump')) }}><ArrowUp size={18} /><strong>JUMP</strong><small>BOOST · 3 FUEL</small></button><button className="action-button mine-button" onClick={() => window.dispatchEvent(new CustomEvent('starlance:mine'))}><Pickaxe size={18} /><strong>MINE</strong><small>LASER EXTRACTION</small></button><button className="action-button" onClick={() => { const text = 'Right here, Captain. Comms are open — ask me anything.'; setPipLines((lines) => [...lines, { from: 'pip', text }]); speakPip(text) }}><Radio size={18} /><strong>CALL</strong><small>OPEN PIP COMMS</small></button><button className="action-button talk-button" onClick={() => void talkToSorn()}><MessageCircle size={18} /><strong>TALK</strong><small>SORN · THE NATIVE</small></button><button className="action-button ship-button" onClick={() => setMode('SHIP')}><Rocket size={18} /><strong>SHIP</strong><small>RETURN TO SHIP</small></button><button className="action-button thaw-button" onClick={() => (thawDeployed ? recallThaw() : deployThaw())}><Flame size={18} /><strong>THAW</strong><small>{thawDeployed ? 'RECALL DRONE' : 'DEPLOY DRONE'}</small></button></div>
      </div>
      {mineHint && <div className="mine-toast">{mineHint}</div>}
      <Stick side="left" input={flightInput.stickL} />
      <Stick side="right" input={flightInput.stickR} label="STICK · CAMERA" />
    </>}

    {mode === 'LAUNCH' && <video className="launch-video" src="/blastoff.mp4" preload="auto" autoPlay muted playsInline onEnded={() => setMode('FLIGHT')} onClick={() => setMode('FLIGHT')} onError={() => setMode('FLIGHT')} />}

    {thawVideo && <video className="launch-video" src="/thaw-deploy.mp4" preload="auto" autoPlay muted playsInline onEnded={finishDeploy} onClick={finishDeploy} onError={finishDeploy} />}

    {mode === 'SHIP' && <>
      <header className="flight-header ship-header"><div className="brand-chip"><span className="brand-mark">S</span><div><strong>THE WAYFARER</strong><small>SHIP SYSTEMS <i /> ONLINE</small></div></div></header>
      <div className="ship-stage" ref={shipStageRef} aria-hidden="true">
        <img className="ship-dash" src={PLANET_VIEWS[currentPlanet]} alt="" />
      </div>
      <video src="/blastoff.mp4" preload="auto" muted playsInline style={{ display: 'none' }} aria-hidden="true" />
      <section className="ship-interior"><div className="section-kicker"><span /> CARGO & SYSTEMS</div><h2>Ship status</h2>
        <div className="holo-hud" aria-label="Ship status hologram">
          <div className="holo-head"><span>WAYFARER OS · CONSOLE 03</span><span className="holo-live"><i /> LIVE TELEMETRY</span></div>
          <div className="holo-main">
            <div className="holo-gauge">
              <svg viewBox="0 0 72 72" className={fuel < 25 ? 'gauge critical' : 'gauge'} aria-hidden="true">
                <circle className="gauge-track" cx="36" cy="36" r="30" />
                <circle className="gauge-ticks" cx="36" cy="36" r="30" />
                <circle className="gauge-value" cx="36" cy="36" r="30" style={{ strokeDashoffset: 188.5 - (188.5 * Math.max(0, Math.min(100, fuel))) / 100 }} />
              </svg>
              <div className="gauge-center"><strong>{Math.ceil(fuel)}<small>%</small></strong><span>FUEL</span></div>
            </div>
            <div className="holo-gauge">
              <svg viewBox="0 0 72 72" className="gauge shield" aria-hidden="true">
                <circle className="gauge-track" cx="36" cy="36" r="30" />
                <circle className="gauge-ticks" cx="36" cy="36" r="30" />
                <circle className="gauge-value" cx="36" cy="36" r="30" style={{ strokeDashoffset: 188.5 - (188.5 * Math.max(0, Math.min(100, shield))) / 100 }} />
              </svg>
              <div className="gauge-center"><strong>{shield}<small>%</small></strong><span>SHIELD</span></div>
            </div>
            <div className="holo-digits">
              <div><span>ROCK</span><strong>{rock}</strong></div>
              <div><span>CRYSTAL</span><strong>{crystal}</strong></div>
              <div className="holo-hold"><span>HOLD VALUE</span><strong>¢{holdValue.toLocaleString()}</strong><small>{rock + crystal} UNITS CARGO</small></div>
            </div>
          </div>
        </div>
        <div className="ship-actions"><button className="conversion-button" onClick={() => { gameAudio.distill(); distillFuel() }} disabled={rock < 4 || fuel >= 100}><span className="conversion-icon"><Fuel size={18} /></span><span><strong>Distill fuel</strong><small>4 rock → +18% fuel</small></span><span className="convert-mark">↗</span></button><button className="conversion-button" onClick={() => { gameAudio.forge(); forgeWeapon() }} disabled={crystal < 2}><span className="conversion-icon amber"><Sparkles size={18} /></span><span><strong>Forge weapon</strong><small>2 crystal → +1 bomb <b>· {bombs} READY</b></small></span><span className="convert-mark">↗</span></button><button className="conversion-button" onClick={() => (thawDeployed ? recallThaw() : deployThaw())}><span className="conversion-icon amber"><Flame size={18} /></span><span><strong>{thawDeployed ? 'Recall Thaw' : 'Deploy Thaw'}</strong><small>{thawDeployed ? 'MELT DRONE · RETURN TO BAY' : 'MELT DRONE · TETHERED'}</small></span><span className="convert-mark">↗</span></button></div>
        <div className="ship-launch-row">
          <button className="exit-vehicle-button" onClick={goSurface}><ChevronDown size={15} /> EXIT VEHICLE</button>
          <button className="blastoff-button-red" onClick={blastoff}><span>BLASTOFF</span><Rocket size={15} /><small>RETURN TO ORBIT</small></button>
        </div>
      </section>
    </>}

    {mode === 'STRANDED' && <section className="stranded-screen"><div className="stranded-stars" /><div className="distress-mark"><Radio size={26} /></div><span className="eyebrow"><span /> SIGNAL LOST</span><h1>STRANDED</h1><p>Fuel reserves depleted.<br />The stars go quiet around you.</p><div className="distress-data"><span>LAST KNOWN SECTOR<strong>OUTER REACH · 07</strong></span><span>SHIP STATUS<strong>POWER OFFLINE</strong></span></div><button className="primary-button" onClick={() => restart()}><span>Restart mission</span><Rocket size={18} /></button><small className="distress-footer">A NEW FLIGHT LOG WILL BEGIN</small></section>}

    {(mode === 'FLIGHT' || mode === 'SURFACE' || mode === 'SHIP') && <div className={`pip-bar ${chatTarget === 'sorn' ? 'sorn' : ''}`} aria-label="Comms chat line">
      <button type="button" className="pip-bar-tag" aria-label={chatTarget === 'sorn' ? 'Back to Pip' : 'Pip comms'} onClick={() => setChatTarget('pip')}><i /> {chatTarget === 'sorn' ? 'SORN' : 'PIP'}</button>
      <p className="pip-bar-line" aria-live="polite">{pipLines.length > 0 ? (pipLines[pipLines.length - 1].from === 'pilot' ? `You: ${pipLines[pipLines.length - 1].text}` : pipLines[pipLines.length - 1].text) : ''}</p>
      <form className="pip-bar-compose" onSubmit={(event) => { event.preventDefault(); void sendMessage() }}>
        <input aria-label={chatTarget === 'sorn' ? 'Message Sorn' : 'Message Pip'} placeholder={chatTarget === 'sorn' ? 'Speak to Sorn…' : 'Ask Pip…'} value={question} onChange={(event) => setQuestion(event.target.value)} />
        <button type="submit" aria-label="Send message" disabled={!question.trim()}><ArrowRight size={15} /></button>
        <button type="button" className={`mic-button ${listening ? 'listening' : ''}`} aria-label="Voice comms — hold to talk" onPointerDown={(e) => { e.preventDefault(); startComms() }} onPointerUp={stopComms} onPointerLeave={stopComms} onPointerCancel={stopComms} onContextMenu={(e) => e.preventDefault()}><Mic size={15} /></button>
      </form>
    </div>}
    {micPrompt && <div className="mic-popup-overlay" role="dialog" aria-modal="true" aria-label="Enable microphone">
      <div className="mic-popup">
        <span className="mic-popup-icon"><Mic size={22} /></span>
        {micPrompt === 'ask' ? <>
          <strong>COMMS MIC OFFLINE</strong>
          <p>Pip can't hear you yet. Enable the microphone to talk to your ship by voice — hold the mic button, speak, release to send.</p>
          <div className="mic-popup-actions">
            <button className="primary-button" onClick={() => void enableMic()}><span>Enable mic</span><Mic size={16} /></button>
            <button className="mic-popup-skip" onClick={() => { micDismissedRef.current = true; setMicPrompt(null) }}>Not now</button>
          </div>
        </> : micPrompt === 'nopopup' ? <>
          <strong>NO POPUP APPEARED</strong>
          <p>The browser never showed its permission pop-up. That happens when the game runs inside another app's built-in browser — the pop-up only exists in the Chrome app itself.</p>
          <div className="mic-popup-actions">
            <a className="primary-button" href="intent://lumina-swart-six.vercel.app/#Intent;scheme=https;package=com.android.chrome;end"><span>Open in Chrome</span></a>
            <button className="mic-popup-skip" onClick={() => void enableMic()}>Try again here</button>
            <button className="mic-popup-skip" onClick={() => { micDismissedRef.current = true; setMicPrompt(null) }}>Keep typing instead</button>
          </div>
        </> : micPrompt === 'blocked' ? <>
          <strong>MIC BLOCKED</strong>
          <p>Chrome blocked the microphone for this site. Tap the icon at the left of the address bar, open Site settings, set Microphone to Allow — then hold the comm button again.</p>
          <div className="mic-popup-actions">
            <button className="primary-button" onClick={() => setMicPrompt(null)}><span>Got it</span></button>
          </div>
        </> : <>
          <strong>VOICE NEEDS CHROME</strong>
          <p>This browser can't hear you — voice comms only work in the Chrome app, and no permission popup will ever appear here. Open the game in Chrome and the mic is yours.</p>
          <div className="mic-popup-actions">
            <a className="primary-button" href="intent://lumina-swart-six.vercel.app/#Intent;scheme=https;package=com.android.chrome;end"><span>Open in Chrome</span></a>
            <button className="mic-popup-skip" onClick={() => { micDismissedRef.current = true; setMicPrompt(null) }}>Keep typing instead</button>
          </div>
        </>}
        {micDiag && <p className="mic-popup-diag">{micDiag}</p>}
        {(micPrompt === 'nopopup' || micPrompt === 'chrome') && <button className="mic-popup-skip" onClick={copyGameLink}>{linkCopied ? 'Link copied — paste it into Chrome' : 'Copy link instead'}</button>}
      </div>
    </div>}
    {(mode === 'SHIP' || mode === 'SURFACE') && <button className="audio-toggle" onClick={toggleMute} aria-label={muted ? 'Unmute sound' : 'Mute sound'}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>}
  </main>
}
