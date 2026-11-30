'use client'

// Procedural sound design for Starlance (Will, 2026-11-29): no audio
// files — everything is synthesized with WebAudio. Two ambient beds
// (ship interior, planet surface) plus one-shot effects for mining
// and for converting resources in the ship. The context is unlocked
// from the shell's pointer-down handler, so beds start on the first
// tap and follow the game mode from there.

type Ambience = 'ship' | 'surface' | 'none'

type Layer = {
  stop: () => void
  gain: GainNode
}

class GameAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private layer: Layer | null = null
  private ambience: Ambience = 'none'
  private timers: number[] = []
  muted = false

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (!AC) return
        this.ctx = new AC()
        this.master = this.ctx.createGain()
        this.master.gain.value = this.muted ? 0 : 0.9
        this.master.connect(this.ctx.destination)
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
    } catch { /* no audio on this device — the game stays silent */ }
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.1)
    }
  }

  setMode(mode: string) {
    // Blastoff gets its rocket the moment LAUNCH starts — before the
    // ambience early-return below, since LAUNCH shares the ship bed.
    if (mode === 'LAUNCH') {
      this.unlock()
      this.rocket()
    }
    const next: Ambience = mode === 'SHIP' || mode === 'TITLE' || mode === 'LAUNCH' || mode === 'FLIGHT'
      ? 'ship'
      : mode === 'SURFACE' ? 'surface' : 'none'
    if (next === this.ambience) return
    this.ambience = next
    this.unlock()
    if (!this.ctx || !this.master) return
    this.stopLayer()
    if (next === 'ship') this.layer = this.startShip(mode === 'TITLE' ? 0.5 : 0.9)
    else if (next === 'surface') this.layer = this.startSurface()
  }

  // --- shared builders -------------------------------------------------

  private noise(): AudioBuffer {
    const ctx = this.ctx!
    if (this.noiseBuffer) return this.noiseBuffer
    const len = ctx.sampleRate * 3
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1
      last = (last + 0.02 * white) / 1.02 // brown-ish integration
      data[i] = last * 3.2
    }
    this.noiseBuffer = buffer
    return buffer
  }

  private noiseSource(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource()
    src.buffer = this.noise()
    src.loop = true
    return src
  }

  private ping(freq: number, at: number, dur: number, peak: number, type: OscillatorType, dest: AudioNode) {
    const ctx = this.ctx!
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.value = freq
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(peak, at + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    osc.connect(g).connect(dest)
    osc.start(at)
    osc.stop(at + dur + 0.05)
  }

  private every(minMs: number, maxMs: number, fn: () => void) {
    const tick = () => {
      fn()
      const id = window.setTimeout(tick, minMs + Math.random() * (maxMs - minMs))
      this.timers.push(id)
    }
    const id = window.setTimeout(tick, minMs + Math.random() * (maxMs - minMs))
    this.timers.push(id)
  }

  private stopLayer() {
    this.timers.forEach((id) => window.clearTimeout(id))
    this.timers = []
    const layer = this.layer
    this.layer = null
    if (!layer || !this.ctx) return
    const t = this.ctx.currentTime
    layer.gain.gain.cancelScheduledValues(t)
    layer.gain.gain.setTargetAtTime(0, t, 0.35)
    window.setTimeout(() => { try { layer.stop() } catch { /* already gone */ } }, 1400)
  }

  private bed(scale: number): { gain: GainNode; nodes: AudioNode[]; stop: () => void } {
    const ctx = this.ctx!
    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.gain.setTargetAtTime(scale, ctx.currentTime, 1.2)
    gain.connect(this.master!)
    const nodes: AudioNode[] = []
    return {
      gain,
      nodes,
      stop: () => {
        nodes.forEach((n) => { try { (n as AudioBufferSourceNode).stop?.() } catch { /* */ } try { n.disconnect() } catch { /* */ } })
        try { gain.disconnect() } catch { /* */ }
      },
    }
  }

  // --- ambience: inside the ship ---------------------------------------
  // Low reactor drone, soft air handling, and the occasional quiet
  // console blip — the room tone of a working spacecraft.
  private startShip(scale: number): Layer {
    const ctx = this.ctx!
    const bed = this.bed(scale)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 260
    lp.connect(bed.gain)
    bed.nodes.push(lp)
    for (const [freq, g] of [[54, 0.055], [108.4, 0.028], [162.2, 0.012]] as const) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = freq
      const og = ctx.createGain()
      og.gain.value = g
      osc.connect(og).connect(lp)
      osc.start()
      bed.nodes.push(osc, og)
    }
    const air = this.noiseSource()
    const airFilter = ctx.createBiquadFilter()
    airFilter.type = 'bandpass'
    airFilter.frequency.value = 460
    airFilter.Q.value = 0.5
    const airGain = ctx.createGain()
    airGain.gain.value = 0.014
    const airLfo = ctx.createOscillator()
    airLfo.frequency.value = 0.07
    const airLfoGain = ctx.createGain()
    airLfoGain.gain.value = 0.006
    airLfo.connect(airLfoGain).connect(airGain.gain)
    air.connect(airFilter).connect(airGain).connect(bed.gain)
    air.start()
    airLfo.start()
    bed.nodes.push(air, airFilter, airGain, airLfo, airLfoGain)
    this.every(2600, 6500, () => {
      if (!this.ctx) return
      const notes = [987.77, 1174.66, 1318.51, 1567.98]
      this.ping(notes[Math.floor(Math.random() * notes.length)], this.ctx.currentTime, 0.5, 0.018, 'sine', bed.gain)
    })
    this.startMusic(bed, { pulse: true, arpMs: 1200 })
    return bed
  }

  // --- ambience: exploring the surface ---------------------------------
  // Wind that breathes through the canyon, a deep sub rumble under
  // the ice, and sparse icy chimes carried on the gusts.
  private startSurface(): Layer {
    const ctx = this.ctx!
    const bed = this.bed(0.9)
    const wind = this.noiseSource()
    const windFilter = ctx.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 380
    windFilter.Q.value = 0.7
    const windGain = ctx.createGain()
    windGain.gain.value = 0.05
    const gustLfo = ctx.createOscillator()
    gustLfo.frequency.value = 0.09
    const gustDepth = ctx.createGain()
    gustDepth.gain.value = 0.028
    gustLfo.connect(gustDepth).connect(windGain.gain)
    const sweepLfo = ctx.createOscillator()
    sweepLfo.frequency.value = 0.05
    const sweepDepth = ctx.createGain()
    sweepDepth.gain.value = 190
    sweepLfo.connect(sweepDepth).connect(windFilter.frequency)
    wind.connect(windFilter).connect(windGain).connect(bed.gain)
    wind.start()
    gustLfo.start()
    sweepLfo.start()
    bed.nodes.push(wind, windFilter, windGain, gustLfo, gustDepth, sweepLfo, sweepDepth)
    const sub = ctx.createOscillator()
    sub.type = 'sine'
    sub.frequency.value = 38
    const subGain = ctx.createGain()
    subGain.gain.value = 0.016
    sub.connect(subGain).connect(bed.gain)
    sub.start()
    bed.nodes.push(sub, subGain)
    this.every(4200, 9500, () => {
      if (!this.ctx) return
      const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]
      const t = this.ctx.currentTime
      this.ping(scale[Math.floor(Math.random() * scale.length)], t, 2.6, 0.016, 'triangle', bed.gain)
      if (Math.random() < 0.4) {
        this.ping(scale[Math.floor(Math.random() * scale.length)], t + 0.35, 2.2, 0.011, 'triangle', bed.gain)
      }
    })
    this.startMusic(bed, { pulse: false, arpMs: 2400 })
    return bed
  }

  // --- music: ethereal soft techno --------------------------------------
  // Slow chord pads (Am9 → Fmaj9 → Cmaj9 → Gadd9) through a feedback
  // delay for space, sparse bell arpeggios on the chord tones, and —
  // in the ship — a soft 100 BPM pulse underneath. The surface keeps
  // the pads and bells but drops the pulse: same family, airier.
  private startMusic(bed: { gain: GainNode; nodes: AudioNode[] }, opts: { pulse: boolean; arpMs: number }) {
    const ctx = this.ctx!
    const bus = ctx.createGain()
    bus.gain.value = 0.9
    bus.connect(bed.gain)
    const delay = ctx.createDelay(1.5)
    delay.delayTime.value = 0.42
    const feedback = ctx.createGain()
    feedback.gain.value = 0.38
    const wet = ctx.createGain()
    wet.gain.value = 0.3
    bus.connect(delay)
    delay.connect(feedback).connect(delay)
    delay.connect(wet).connect(bed.gain)
    bed.nodes.push(bus, delay, feedback, wet)

    const CHORDS = [
      [110.0, 164.81, 246.94, 329.63],
      [87.31, 130.81, 220.0, 329.63],
      [130.81, 196.0, 293.66, 329.63],
      [98.0, 146.83, 220.0, 293.66],
    ]
    let chordIdx = 0
    let current = CHORDS[0]
    const playChord = () => {
      if (!this.ctx) return
      current = CHORDS[chordIdx % CHORDS.length]
      chordIdx++
      const t = ctx.currentTime
      current.forEach((freq, i) => {
        const osc = ctx.createOscillator()
        osc.type = 'triangle'
        osc.frequency.value = freq
        osc.detune.value = (i - 1.5) * 4
        const g = ctx.createGain()
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(0.017, t + 2.6)
        g.gain.setValueAtTime(0.017, t + 7.5)
        g.gain.linearRampToValueAtTime(0, t + 11)
        osc.connect(g).connect(bus)
        osc.start(t)
        osc.stop(t + 11.2)
      })
      const sub = ctx.createOscillator()
      sub.type = 'sine'
      sub.frequency.value = current[0] / 2
      const sg = ctx.createGain()
      sg.gain.setValueAtTime(0, t)
      sg.gain.linearRampToValueAtTime(0.012, t + 2.6)
      sg.gain.setValueAtTime(0.012, t + 7.5)
      sg.gain.linearRampToValueAtTime(0, t + 11)
      sub.connect(sg).connect(bus)
      sub.start(t)
      sub.stop(t + 11.2)
    }
    playChord()
    this.every(8000, 8000, playChord)
    this.every(opts.arpMs, opts.arpMs, () => {
      if (!this.ctx || Math.random() < 0.35) return
      const tone = current[Math.floor(Math.random() * current.length)] * 2
      this.ping(tone, this.ctx.currentTime, 1.9, 0.02, 'sine', bus)
    })
    if (opts.pulse) {
      this.every(600, 600, () => {
        if (!this.ctx) return
        const t = ctx.currentTime
        const kick = ctx.createOscillator()
        kick.type = 'sine'
        kick.frequency.setValueAtTime(112, t)
        kick.frequency.exponentialRampToValueAtTime(42, t + 0.11)
        const kg = ctx.createGain()
        kg.gain.setValueAtTime(0.11, t)
        kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.13)
        kick.connect(kg).connect(bed.gain)
        kick.start(t)
        kick.stop(t + 0.15)
        // Offbeat hat tick, barely there.
        const hat = this.noiseSource()
        const hp = ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.value = 7000
        const hg = ctx.createGain()
        hg.gain.setValueAtTime(0.0001, t + 0.3)
        hg.gain.exponentialRampToValueAtTime(0.012, t + 0.31)
        hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
        hat.connect(hp).connect(hg).connect(bed.gain)
        hat.start(t + 0.3)
        hat.stop(t + 0.38)
      })
    }
  }

  zap() {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(1750, t)
    osc.frequency.exponentialRampToValueAtTime(160, t + 0.22)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 3200
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.07, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24)
    osc.connect(lp).connect(g).connect(this.master!)
    osc.start(t)
    osc.stop(t + 0.26)
  }

  // --- one-shots ---------------------------------------------------------

  private out(): AudioNode | null {
    this.unlock()
    return this.master
  }

  coin() {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    // Coin ching (Will, 2026-11-29): the arcade two-tone — B5 up to
    // E6, square wave with a bright metallic partial on top.
    const notes: [number, number, number][] = [[987.77, 0, 0.07], [1318.51, 0.07, 0.34]]
    for (const [f, dt, dur] of notes) {
      const o = ctx.createOscillator()
      o.type = 'square'
      o.frequency.value = f
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t + dt)
      g.gain.exponentialRampToValueAtTime(0.05, t + dt + 0.012)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + dur)
      o.connect(g).connect(this.master!)
      o.start(t + dt)
      o.stop(t + dt + dur + 0.05)
      this.ping(f * 2, t + dt, dur * 0.6, 0.016, 'sine', this.master!)
    }
  }

  mine(kind: 'rock' | 'crystal') {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    if (kind === 'crystal') {
      // Bright shimmer: three ascending pings over a sparkle of noise.
      ;[1318.51, 1567.98, 2093.0].forEach((f, i) => this.ping(f, t + i * 0.06, 0.55, 0.06, 'sine', this.master!))
      const sparkle = this.noiseSource()
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 5200
      const sg = ctx.createGain()
      sg.gain.setValueAtTime(0.05, t)
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
      sparkle.connect(hp).connect(sg).connect(this.master!)
      sparkle.start(t)
      sparkle.stop(t + 0.35)
    } else {
      // Crunch and weight: a noise burst, a low thud, two stone clinks.
      const burst = this.noiseSource()
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 850
      bp.Q.value = 0.8
      const bg = ctx.createGain()
      bg.gain.setValueAtTime(0.22, t)
      bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
      burst.connect(bp).connect(bg).connect(this.master!)
      burst.start(t)
      burst.stop(t + 0.2)
      const thud = ctx.createOscillator()
      thud.type = 'sine'
      thud.frequency.setValueAtTime(130, t)
      thud.frequency.exponentialRampToValueAtTime(48, t + 0.18)
      const tg = ctx.createGain()
      tg.gain.setValueAtTime(0.16, t)
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
      thud.connect(tg).connect(this.master!)
      thud.start(t)
      thud.stop(t + 0.22)
      this.ping(2350, t + 0.03, 0.09, 0.05, 'triangle', this.master!)
      this.ping(3150, t + 0.1, 0.08, 0.035, 'triangle', this.master!)
    }
  }

  mineMiss() {
    if (!this.ctx || !this.out()) return
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(150, t)
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.13)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.07, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14)
    osc.connect(g).connect(this.master!)
    osc.start(t)
    osc.stop(t + 0.16)
  }

  distill() {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    // Refinery cycle: a filter sweep rises, liquid gurgles through,
    // and it settles with a soft hiss.
    const noise = this.noiseSource()
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(280, t)
    lp.frequency.exponentialRampToValueAtTime(2300, t + 0.65)
    lp.frequency.exponentialRampToValueAtTime(500, t + 1.0)
    const ng = ctx.createGain()
    ng.gain.setValueAtTime(0.0001, t)
    ng.gain.exponentialRampToValueAtTime(0.09, t + 0.25)
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 1.05)
    noise.connect(lp).connect(ng).connect(this.master!)
    noise.start(t)
    noise.stop(t + 1.1)
    const glide = ctx.createOscillator()
    glide.type = 'sine'
    glide.frequency.setValueAtTime(210, t)
    glide.frequency.exponentialRampToValueAtTime(430, t + 0.6)
    const gg = ctx.createGain()
    gg.gain.setValueAtTime(0.045, t)
    gg.gain.exponentialRampToValueAtTime(0.0001, t + 0.75)
    glide.connect(gg).connect(this.master!)
    glide.start(t)
    glide.stop(t + 0.8)
    this.ping(1567.98, t + 0.72, 0.4, 0.03, 'sine', this.master!)
  }

  forge() {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    // Fabricator: a metallic clang, a power sweep, a settling clunk.
    for (const [f, p] of [[622, 0.05], [933, 0.038], [1244, 0.028]] as const) {
      this.ping(f, t, 0.5, p, 'square', this.master!)
    }
    const sweep = ctx.createOscillator()
    sweep.type = 'sawtooth'
    sweep.frequency.setValueAtTime(280, t + 0.05)
    sweep.frequency.exponentialRampToValueAtTime(920, t + 0.5)
    const sg = ctx.createGain()
    sg.gain.setValueAtTime(0.0001, t + 0.05)
    sg.gain.exponentialRampToValueAtTime(0.022, t + 0.2)
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.55)
    const sFilter = ctx.createBiquadFilter()
    sFilter.type = 'lowpass'
    sFilter.frequency.value = 1800
    sweep.connect(sFilter).connect(sg).connect(this.master!)
    sweep.start(t + 0.05)
    sweep.stop(t + 0.6)
    const clunk = ctx.createOscillator()
    clunk.type = 'sine'
    clunk.frequency.setValueAtTime(160, t + 0.52)
    clunk.frequency.exponentialRampToValueAtTime(60, t + 0.66)
    const cg = ctx.createGain()
    cg.gain.setValueAtTime(0.11, t + 0.52)
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.68)
    clunk.connect(cg).connect(this.master!)
    clunk.start(t + 0.52)
    clunk.stop(t + 0.7)
  }

  rocket() {
    if (!this.ctx || !this.out()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    // Blastoff (Will, 2026-11-29): it has to SOUND like a rocket.
    // Brown-noise roar through a lowpass that tears open as the
    // engines light, a band-passed crackle layer on top, and a sub
    // rumble you feel more than hear — six seconds, swelling then
    // receding as the ship climbs away.
    const roar = this.noiseSource()
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(240, t)
    lp.frequency.exponentialRampToValueAtTime(2600, t + 2.2)
    lp.frequency.exponentialRampToValueAtTime(700, t + 6.0)
    const rg = ctx.createGain()
    rg.gain.setValueAtTime(0.0001, t)
    rg.gain.exponentialRampToValueAtTime(0.5, t + 0.4)
    rg.gain.setValueAtTime(0.5, t + 2.4)
    rg.gain.exponentialRampToValueAtTime(0.0001, t + 6.2)
    const jitter = ctx.createOscillator()
    jitter.type = 'sine'
    jitter.frequency.value = 13
    const jg = ctx.createGain()
    jg.gain.value = 0.05
    jitter.connect(jg).connect(rg.gain)
    roar.connect(lp).connect(rg).connect(this.master!)
    roar.start(t)
    roar.stop(t + 6.4)
    jitter.start(t)
    jitter.stop(t + 6.4)
    const crackle = this.noiseSource()
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(850, t)
    bp.frequency.exponentialRampToValueAtTime(1400, t + 1.8)
    bp.Q.value = 0.8
    const cg2 = ctx.createGain()
    cg2.gain.setValueAtTime(0.0001, t)
    cg2.gain.exponentialRampToValueAtTime(0.1, t + 0.5)
    cg2.gain.exponentialRampToValueAtTime(0.0001, t + 4.6)
    crackle.connect(bp).connect(cg2).connect(this.master!)
    crackle.start(t)
    crackle.stop(t + 4.8)
    const sub = ctx.createOscillator()
    sub.type = 'sine'
    sub.frequency.setValueAtTime(38, t)
    sub.frequency.exponentialRampToValueAtTime(29, t + 5.5)
    const sg2 = ctx.createGain()
    sg2.gain.setValueAtTime(0.0001, t)
    sg2.gain.exponentialRampToValueAtTime(0.3, t + 0.5)
    sg2.gain.exponentialRampToValueAtTime(0.0001, t + 6.0)
    sub.connect(sg2).connect(this.master!)
    sub.start(t)
    sub.stop(t + 6.2)
  }
}

export const gameAudio = new GameAudio()
