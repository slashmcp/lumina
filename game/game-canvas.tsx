'use client'

import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { useGameStore, type PlanetName } from './store'
import { flightInput, surfaceState } from './input'
import { gameAudio } from './audio'

// Planet identity colors carried over from Starlance v1.
const PLANET_COLORS: Record<PlanetName, number> = {
  'Lyra Prime': 0x3a5fa8,
  'Kestrel Reach': 0xa8553a,
  'Vela Drift': 0x4a9a6a,
  Orison: 0x7b5aa8,
}

const GROUND_COLORS: Record<PlanetName, number> = {
  'Lyra Prime': 0x2c3e57,
  'Kestrel Reach': 0x5a3226,
  'Vela Drift': 0x274435,
  Orison: 0x453a5e,
}

// Surface ice, from the inspo photos (gf-19/gf-20): a dark frozen base
// with the resource glowing through it — cyan veins inside the ice.
function makeIceTexture(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#8b98a5'
  g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 380; i++) {
    const v = 120 + Math.floor(Math.random() * 70)
    g.fillStyle = `rgba(${v * 0.92},${v},${v * 1.08},${0.10 + Math.random() * 0.16})`
    g.beginPath()
    g.ellipse(Math.random() * 512, Math.random() * 512, 14 + Math.random() * 80, 9 + Math.random() * 50, Math.random() * 3, 0, Math.PI * 2)
    g.fill()
  }
  g.lineWidth = 1.7
  for (let i = 0; i < 30; i++) {
    g.strokeStyle = `rgba(110,235,250,${0.25 + Math.random() * 0.45})`
    g.shadowColor = '#50e6f5'
    g.shadowBlur = 8
    g.beginPath()
    let x = Math.random() * 512
    let y = Math.random() * 512
    g.moveTo(x, y)
    for (let j = 0; j < 4; j++) {
      x += (Math.random() - 0.5) * 140
      y += (Math.random() - 0.5) * 140
      g.lineTo(x, y)
    }
    g.stroke()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(5, 5)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// Procedural planet skins (Will, 2026-11-29): canvas textures so the
// destination worlds read as places, not billiard balls — mottled
// terrain, banding, and polar caps where the fiction wants them.
function makePlanetTexture(name: PlanetName): THREE.CanvasTexture {
  const palettes: Record<PlanetName, { base: string; dark: string; light: string; cap: string | null; band: number }> = {
    'Lyra Prime': { base: '#b85c28', dark: '#7a3410', light: '#e08a4a', cap: null, band: 0.25 },
    'Kestrel Reach': { base: '#7fa8c9', dark: '#4a7196', light: '#cfe6f5', cap: '#f4fafd', band: 0.12 },
    'Vela Drift': { base: '#d9b878', dark: '#a8834a', light: '#f2e2b0', cap: null, band: 0.85 },
    'Orison': { base: '#6a4a9e', dark: '#3d2566', light: '#9a76d6', cap: null, band: 0.3 },
  }
  const p = palettes[name]
  const cv = document.createElement('canvas')
  cv.width = 512
  cv.height = 256
  const g = cv.getContext('2d')!
  g.fillStyle = p.base
  g.fillRect(0, 0, 512, 256)
  for (let i = 0; i < 26; i++) {
    const y = Math.random() * 256
    g.fillStyle = Math.random() < 0.5 ? p.dark : p.light
    g.globalAlpha = 0.05 + Math.random() * p.band * 0.22
    g.fillRect(0, y, 512, 3 + Math.random() * 14)
  }
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 512
    const y = Math.random() * 256
    const r = 2 + Math.random() * 13
    g.fillStyle = Math.random() < 0.5 ? p.dark : p.light
    g.globalAlpha = 0.05 + Math.random() * 0.13
    g.beginPath()
    g.ellipse(x, y, r, r * (0.4 + Math.random() * 0.4), 0, 0, Math.PI * 2)
    g.fill()
  }
  g.globalAlpha = 1
  if (p.cap) {
    const grad = g.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, p.cap)
    grad.addColorStop(0.16, p.cap)
    grad.addColorStop(0.24, 'rgba(255,255,255,0)')
    grad.addColorStop(0.76, 'rgba(255,255,255,0)')
    grad.addColorStop(0.84, p.cap)
    grad.addColorStop(1, p.cap)
    g.fillStyle = grad
    g.fillRect(0, 0, 512, 256)
  }
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// Shaped flap planform (Will, 2026-11-30 — "the fins are square"):
// a swept trapezoid in the spirit of Ship 42's flaps — full chord at
// the root, shorter chord at the tip, the top edge swept down harder
// than the bottom — extruded with a small bevel so the edge catches
// light instead of reading as a flat card. Local frame: x = span
// (0 at the root, span at the tip), y = vertical, z = thickness,
// centered.
function flapGeometry(span: number, rootHalf: number, tipTop: number, tipBottom: number, thickness: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(0, -rootHalf)
  shape.lineTo(0, rootHalf)
  shape.lineTo(span, tipTop)
  shape.lineTo(span, tipBottom)
  shape.closePath()
  const bevel = Math.min(0.02, thickness * 0.22)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, thickness - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 1,
  })
  geo.translate(0, 0, -thickness / 2 + bevel)
  return geo
}

// The windward tile skin for a flight-ship flap: the same planform,
// shrunk slightly, as a flat face.
function flapFaceGeometry(span: number, rootHalf: number, tipTop: number, tipBottom: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(0.015, -rootHalf * 0.9)
  shape.lineTo(0.015, rootHalf * 0.9)
  shape.lineTo(span * 0.94, tipTop * 0.9)
  shape.lineTo(span * 0.94, tipBottom * 0.9)
  shape.closePath()
  return new THREE.ShapeGeometry(shape)
}

function buildShip(flame: boolean): { group: THREE.Group; flame: THREE.Mesh | null } {
  const group = new THREE.Group()
  // Hull paneling (Will, 2026-11-29 upgrade): seams and rivets in a
  // canvas texture, so the steel reads as plates, not a tin can.
  const hullCv = document.createElement('canvas')
  hullCv.width = 256
  hullCv.height = 256
  const hg = hullCv.getContext('2d')!
  hg.fillStyle = '#e9edf1'
  hg.fillRect(0, 0, 256, 256)
  hg.strokeStyle = 'rgba(70,78,88,0.55)'
  hg.lineWidth = 2
  for (const x of [0, 64, 128, 192]) { hg.beginPath(); hg.moveTo(x, 0); hg.lineTo(x, 256); hg.stroke() }
  for (const y of [52, 128, 204]) { hg.beginPath(); hg.moveTo(0, y); hg.lineTo(256, y); hg.stroke() }
  hg.fillStyle = 'rgba(70,78,88,0.8)'
  for (let x = 8; x < 256; x += 16) {
    for (const y of [52, 128, 204]) { hg.beginPath(); hg.arc(x, y - 5, 1.6, 0, Math.PI * 2); hg.fill() }
  }
  const hullTex = new THREE.CanvasTexture(hullCv)
  hullTex.wrapS = THREE.RepeatWrapping
  const steel = new THREE.MeshStandardMaterial({ color: 0xc9ced6, map: hullTex, metalness: 0.85, roughness: 0.38 })
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3a4149, metalness: 0.85, roughness: 0.45 })
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xd8542e, metalness: 0.4, roughness: 0.5, emissive: 0x903312, emissiveIntensity: 0.35 })

  // A true Starship silhouette (Will, 2026-11-30 — the aft pass):
  // constant-diameter hull, a long ogive nose instead of a cone,
  // the black heat-tile flank on the belly, two forward flaps and
  // two big aft flaps in ONE plane, an engine skirt, and the full
  // Raptor cluster — three sea-level bells in a triangle inside
  // three big vacuum bells. From the chase camera the aft IS the
  // ship: skirt, six bells, flaps.
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 3.4, 28), steel)
  group.add(body)

  const ogivePts: THREE.Vector2[] = []
  for (let i = 0; i <= 12; i++) {
    const t = i / 12
    ogivePts.push(new THREE.Vector2(Math.max(0.001, 0.6 * Math.pow(Math.cos(t * Math.PI * 0.5), 0.62)), 1.7 + t * 1.75))
  }
  const nose = new THREE.Mesh(new THREE.LatheGeometry(ogivePts, 28), steel)
  group.add(nose)

  // Windward heat tiles (verified against the real ship, Will,
  // 2026-11-30): ONE whole side is black tile — nose to skirt —
  // and the other side is bare steel with the windows. The tiled
  // side is local +Z: in flight attitude that is the side the
  // chase camera sees, the way the real ship belly-flops toward
  // you. Hull sector + a matching sector lathed over the ogive.
  const tileMat = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.92, metalness: 0.08 })
  const tileFlank = new THREE.Mesh(
    new THREE.CylinderGeometry(0.608, 0.608, 3.3, 12, 1, true, -0.95, 1.9),
    tileMat,
  )
  group.add(tileFlank)
  const noseTiles = new THREE.Mesh(
    new THREE.LatheGeometry(ogivePts.map((p) => new THREE.Vector2(p.x + 0.008, p.y)), 12, -0.95, 1.9),
    tileMat,
  )
  group.add(noseTiles)

  // Windows live on the leeward (bare steel) side only — a partial
  // band on local -Z, not a ring around the whole hull.
  const windowBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.615, 0.615, 0.3, 12, 1, true, Math.PI - 0.65, 1.3),
    new THREE.MeshStandardMaterial({ color: 0x16222d, metalness: 0.6, roughness: 0.18, emissive: 0x0d2b36, emissiveIntensity: 0.7 }),
  )
  windowBand.position.y = 1.45
  group.add(windowBand)

  // Suit-orange accent band under the windows — the Wayfarer's livery.
  const accent = new THREE.Mesh(new THREE.CylinderGeometry(0.618, 0.618, 0.13, 12, 1, true, Math.PI - 0.65, 1.3), accentMat)
  accent.position.y = 1.12
  group.add(accent)

  // Flaps in one plane, like the real ship: small forward flaps up
  // by the nose, big aft flaps at the skirt, slightly deflected.
  // Ship 42 pass (Will, 2026-11-30): swept trapezoids, not boxes —
  // root at the hull line, tip chord ~60% of the root, top edge
  // swept down. The -1 side mirrors the same geometry.
  for (const s of [-1, 1]) {
    const fwd = new THREE.Mesh(flapGeometry(0.62, 0.275, 0.13, -0.16, 0.06), darkMetal)
    fwd.position.set(s * 0.51, 2.3, 0)
    fwd.scale.x = s
    fwd.rotation.z = -s * 0.12
    // The flaps are tiled on their windward faces too (real ship).
    const fwdTiles = new THREE.Mesh(flapFaceGeometry(0.62, 0.275, 0.13, -0.16), tileMat)
    fwdTiles.position.z = 0.037
    fwd.add(fwdTiles)
    group.add(fwd)
    const aft = new THREE.Mesh(flapGeometry(0.85, 0.5, 0.3, -0.26, 0.07), darkMetal)
    aft.position.set(s * 0.5, -1.5, 0)
    aft.scale.x = s
    aft.rotation.z = -s * 0.16
    aft.rotation.x = 0.1
    const aftTiles = new THREE.Mesh(flapFaceGeometry(0.85, 0.5, 0.3, -0.26), tileMat)
    aftTiles.position.z = 0.042
    aft.add(aftTiles)
    // Livery band across the lower flap, sized to the taper there.
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.18, 0.078), accentMat)
    stripe.position.set(0.31, -0.32, 0)
    aft.add(stripe)
    group.add(aft)
  }

  // Engine skirt and the Raptor cluster: three sea-level bells in
  // a triangle, three vacuum bells around them, exits near one
  // plane. Bells are open shells, dark inside and out.
  const bellMat = new THREE.MeshStandardMaterial({ color: 0x2c3138, metalness: 0.9, roughness: 0.35, side: THREE.DoubleSide })
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.68, 0.55, 28), darkMetal)
  skirt.position.y = -1.85
  group.add(skirt)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2
    const sl = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.17, 0.36, 14, 1, true), bellMat)
    sl.position.set(Math.sin(a) * 0.17, -2.2, Math.cos(a) * 0.17)
    group.add(sl)
    const a2 = a + Math.PI / 3
    const vac = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.33, 0.6, 18, 1, true), bellMat)
    vac.position.set(Math.sin(a2) * 0.4, -2.25, Math.cos(a2) * 0.4)
    group.add(vac)
  }

  // Cold-gas RCS blocks, nose and tail quads. Maneuvering is RCS work;
  // the main bell burns at blastoff and nowhere else.
  const nozzleGeo = new THREE.BoxGeometry(0.15, 0.15, 0.15)
  for (const ny of [1.85, -1.45]) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      const nozzle = new THREE.Mesh(nozzleGeo, darkMetal)
      nozzle.position.set(Math.sin(a) * 0.62, ny, Math.cos(a) * 0.62)
      group.add(nozzle)
    }
  }

  // Nav lights (port red, starboard green), a whip antenna, and the
  // idle glow inside the engine bell.
  const port = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), new THREE.MeshBasicMaterial({ color: 0xff3524 }))
  port.position.set(-1.38, -1.5, 0)
  group.add(port)
  const starboard = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), new THREE.MeshBasicMaterial({ color: 0x2aff66 }))
  starboard.position.set(1.38, -1.5, 0)
  group.add(starboard)
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.75, 6), darkMetal)
  antenna.position.set(0.18, 3.0, 0)
  antenna.rotation.z = -0.25
  group.add(antenna)
  const antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf2f7fa }))
  antennaTip.position.set(0.27, 3.35, 0)
  group.add(antennaTip)
  // Idle glow inside each sea-level bell throat.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2
    const bellGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 14),
      new THREE.MeshBasicMaterial({ color: 0x9fd8ef, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    bellGlow.rotation.x = Math.PI / 2
    bellGlow.position.set(Math.sin(a) * 0.17, -2.39, Math.cos(a) * 0.17)
    group.add(bellGlow)
  }

  let flameMesh: THREE.Mesh | null = null
  if (flame) {
    flameMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.3, 1.7, 16),
      new THREE.MeshBasicMaterial({ color: 0x86dcf5, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    flameMesh.rotation.x = Math.PI
    flameMesh.position.y = -3.4
    group.add(flameMesh)
    const glow = new THREE.PointLight(0x66ccee, 12, 9)
    glow.position.y = -2.85
    group.add(glow)
  }
  return { group, flame: flameMesh }
}

type PilotRig = {
  hipL: THREE.Group; kneeL: THREE.Group; hipR: THREE.Group; kneeR: THREE.Group
  shL: THREE.Group; elL: THREE.Group; shR: THREE.Group; elR: THREE.Group
}

function buildPilot(): THREE.Group {
  const pilot = new THREE.Group()
  // The real pilot model (Blender, built 2026-11-28: Muse blockout, GPT
  // detail passes, shell-hugging stripe ribbons): ~1.87 m, origin at the
  // feet, faces +Z — same frame the placeholder used, so walking, camera
  // and hop code all carry over unchanged.
  new GLTFLoader().load('/models/pilot.glb', (gltf) => {
    pilot.add(gltf.scene)
    pilot.userData.rig = buildPilotRig(gltf.scene)
  }, undefined, () => {})
  return pilot
}

// The GLB is a static assembly of named parts — no skeleton — so the
// walk cycle is procedural: parts are re-homed into joint pivots at
// the hips / knees / shoulders / elbows (positions measured off the
// model) and the surface tick swings them. attach() keeps every part
// exactly where it was modeled; only the pivots move.
function buildPilotRig(model: THREE.Group): PilotRig {
  const byName = new Map<string, THREE.Object3D>()
  // three's GLTFLoader sanitizes node names (spaces become
  // underscores: 'Boot sole -1' loads as 'Boot_sole_-1') — normalize
  // back so the parts match their modeled names. The first version of
  // this rig matched nothing and the pilot walked stiff (playtest,
  // 2026-11-29); the node harness in rig-test caught it.
  model.traverse((o) => { if (o.name) byName.set(o.name.replace(/_/g, ' '), o) })
  const pivot = (parent: THREE.Object3D, x: number, y: number, z: number) => {
    const p = new THREE.Group()
    p.position.set(x, y, z)
    parent.add(p)
    return p
  }
  const attach = (p: THREE.Group, names: string[], prefixes: string[] = []) => {
    const found: THREE.Object3D[] = []
    byName.forEach((o, n) => {
      if (names.includes(n) || prefixes.some((pre) => n.startsWith(pre))) found.push(o)
    })
    found.forEach((o) => p.attach(o))
  }
  const side = (s: number) => {
    const tag = s < 0 ? '-1' : '1'
    const hip = pivot(model, s * 0.125, 0.97, 0)
    attach(hip, [`Thigh ${tag}`, `Thigh cargo pocket ${tag}`, `Thigh pocket flap ${tag}`, `Hip orange piping ${tag}`], [`Thigh pocket seam ${tag} `])
    const knee = pivot(hip, 0, -0.38, 0)
    attach(knee, [`Knee joint ${tag}`, `Knee armor ${tag}`, `Knee inset ${tag}`, `Shin ${tag}`, `Outer shin orange ${tag}`, `Shin strap ${tag}`, `Ankle gaiter ${tag}`, `Boot body ${tag}`, `Boot sole ${tag}`, `Rounded boot toe ${tag}`])
    const sh = pivot(model, s * 0.235, 1.49, 0)
    attach(sh, [`Shoulder joint ${tag}`, `Upper sleeve ${tag}`, `Upper arm orange band ${tag}`, `Orange shoulder panel ${tag}`])
    const el = pivot(sh, s * 0.05, -0.27, 0.005)
    attach(el, [`Elbow joint ${tag}`, `Elbow armor ${tag}`, `Forearm sleeve ${tag}`, `Forearm orange band ${tag}`, `Wrist cuff ${tag}`, `Glove palm ${tag}`, `Glove thumb ${tag}`], [`Glove finger ${tag}-`])
    return { hip, knee, sh, el }
  }
  const L = side(-1)
  const R = side(1)
  return { hipL: L.hip, kneeL: L.knee, shL: L.sh, elL: L.el, hipR: R.hip, kneeR: R.knee, shR: R.sh, elR: R.el }
}

// The ship as she actually is (inspo lock 2026-11-26, starlance-gf-19):
// a photoreal Starship — 9 m across, ~50 m tall — stainless, black window
// band, splayed landing legs, floodlit pad. Procedural stand-in until a
// true model exists; proportions and furniture follow the photo.
function buildStarship(): THREE.Group {
  const g = new THREE.Group()
  const steel = new THREE.MeshStandardMaterial({ color: 0x848b94, roughness: 0.52, metalness: 0.72 })
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x565b63, roughness: 0.55, metalness: 0.8 })
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.2, metalness: 0.5 })
  const R = 2.35
  const baseY = 3.1
  const bodyH = 15.5
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R, bodyH, 28), steel)
  body.position.y = baseY + bodyH / 2
  g.add(body)
  for (const wy of [0.3, 0.55, 0.78]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 0.015, 0.035, 8, 40), darkSteel)
    ring.rotation.x = Math.PI / 2
    ring.position.y = baseY + bodyH * wy
    g.add(ring)
  }
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.02, R + 0.02, 1.15, 28), bandMat)
  band.position.y = baseY + bodyH - 0.7
  g.add(band)
  const nose = new THREE.Mesh(new THREE.SphereGeometry(R, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2), steel)
  nose.scale.y = 2.1
  nose.position.y = baseY + bodyH
  g.add(nose)
  // Windward heat shield (Will, 2026-11-29): black hexagonal tiles up
  // one flank, like the real Starship — the sector faces the landing
  // site and stops short of the fin roots. One InstancedMesh, ~175
  // ceramic hexes standing just proud of the hull.
  {
    const tileGeo = new THREE.CylinderGeometry(0.335, 0.335, 0.055, 6)
    const tileMat = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.92, metalness: 0.08 })
    const spots: { p: THREE.Vector3; q: THREE.Quaternion }[] = []
    const tUp = new THREE.Vector3(0, 1, 0)
    const dTheta = 0.6 / R
    for (let row = 0; row * 0.52 < bodyH - 2.3; row++) {
      const y = baseY + 0.7 + row * 0.52
      const off = row % 2 === 0 ? 0 : dTheta / 2
      for (let th = -1.35 + off; th <= 0.35; th += dTheta) {
        const radial = new THREE.Vector3(Math.sin(th), 0, Math.cos(th))
        const q = new THREE.Quaternion().setFromUnitVectors(tUp, radial)
        q.multiply(new THREE.Quaternion().setFromAxisAngle(tUp, Math.PI / 6))
        spots.push({ p: radial.clone().multiplyScalar(R + 0.028).setY(y), q })
      }
    }
    const tiles = new THREE.InstancedMesh(tileGeo, tileMat, spots.length)
    const m4 = new THREE.Matrix4()
    spots.forEach((s, i) => {
      m4.compose(s.p, s.q, new THREE.Vector3(1, 1, 1))
      tiles.setMatrixAt(i, m4)
    })
    g.add(tiles)
  }
  // The same aft truth as the flight ship (Will, 2026-11-30): an
  // engine skirt, two aft flaps and two forward flaps in one plane,
  // and six bells — three sea-level Raptors in a triangle inside
  // three big vacuum bells.
  const bellMat = new THREE.MeshStandardMaterial({ color: 0x2c3138, roughness: 0.35, metalness: 0.9, side: THREE.DoubleSide })
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.14, R + 0.2, 1.6, 28), darkSteel)
  skirt.position.y = baseY + 0.5
  g.add(skirt)
  // Ship 42 pass (Will, 2026-11-30): the landed flaps were square
  // slabs — now the same swept trapezoids as the flight ship, big
  // aft fins at the skirt and smaller forward fins up the hull.
  // Each flap keeps the old group's transform; inside it the
  // extruded planform is turned so its span runs radially outward.
  for (const a of [Math.PI / 2, Math.PI * 1.5]) {
    const aftG = new THREE.Group()
    aftG.position.set(Math.sin(a) * (R + 1.05), baseY + 2.1, Math.cos(a) * (R + 1.05))
    aftG.rotation.y = a
    aftG.rotation.z = -Math.sin(a) * 0.1
    const aftGeo = flapGeometry(3.1, 2.7, 1.2, -1.9, 0.16)
    aftGeo.translate(-1.55, 0, 0)
    const aft = new THREE.Mesh(aftGeo, darkSteel)
    aft.rotation.y = -Math.PI / 2
    aftG.add(aft)
    g.add(aftG)
    const fwdG = new THREE.Group()
    fwdG.position.set(Math.sin(a) * (R + 0.55), baseY + bodyH - 2.4, Math.cos(a) * (R + 0.55))
    fwdG.rotation.y = a
    fwdG.rotation.z = -Math.sin(a) * 0.1
    const fwdGeo = flapGeometry(2.0, 1.6, 0.75, -1.05, 0.16)
    fwdGeo.translate(-1.0, 0, 0)
    const fwd = new THREE.Mesh(fwdGeo, darkSteel)
    fwd.rotation.y = -Math.PI / 2
    fwdG.add(fwd)
    g.add(fwdG)
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2
    const sl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.62, 1.05, 14, 1, true), bellMat)
    sl.position.set(Math.sin(a) * 0.55, baseY - 0.55, Math.cos(a) * 0.55)
    g.add(sl)
    const a2 = a + Math.PI / 3
    const vac = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.18, 1.8, 18, 1, true), bellMat)
    vac.position.set(Math.sin(a2) * 1.35, baseY - 0.8, Math.cos(a2) * 1.35)
    g.add(vac)
  }
  const up = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 3
    const top = new THREE.Vector3(Math.sin(a) * R * 0.9, baseY + 1.4, Math.cos(a) * R * 0.9)
    const foot = new THREE.Vector3(Math.sin(a) * 4.6, 0.1, Math.cos(a) * 4.6)
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, top.distanceTo(foot), 8), steel)
    strut.position.copy(top).lerp(foot, 0.5)
    strut.quaternion.setFromUnitVectors(up, foot.clone().sub(top).normalize())
    g.add(strut)
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.16, 10), darkSteel)
    pad.position.copy(foot)
    g.add(pad)
  }
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xf4f8ff })
  for (const lx of [-6.5, 6.5]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.4, 6), darkSteel)
    post.position.set(lx, 1.7, 3.5)
    g.add(post)
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.22), lampMat)
    head.position.set(lx, 3.45, 3.5)
    g.add(head)
    const spot = new THREE.SpotLight(0xdfeaff, 120, 34, 0.75, 0.6, 1)
    spot.position.set(lx, 3.45, 3.5)
    spot.target.position.set(0, 2, 0)
    g.add(spot)
    g.add(spot.target)
  }
  // True scale: ~9 units across the base, ~47 tall against a 1.8-unit
  // pilot — the real 9 m / 50 m proportions. She should dwarf the site.
  g.scale.setScalar(2)
  return g
}

// The harvester drone (inspo lock 2026-11-26, starlance-gf-20): a chunky
// ducted-fan flyer — belly laser melts the ice, the hose vacuums the
// meltwater up into the frosted tank. Distill feedstock, live on stage.
function buildDrone() {
  const g = new THREE.Group()
  const blades: THREE.Object3D[] = []
  // The real harvester model (Blender, from Will's concept image,
  // 2026-11-28): bulbous brushed-steel hull, two downward ducted fans on
  // tilt actuators, frosted tank slung crosswise under the belly. The
  // scene's own long beam / hose / melt pool stay (they're tuned to the
  // terrain), so the model's short built-in FX are hidden. Fan blades
  // are re-homed into hub spin groups so the animation loop's
  // rotation.y spin keeps working.
  new GLTFLoader().load('/models/drone.glb', (gltf) => {
    const model = gltf.scene
    model.scale.setScalar(1.5)
    model.position.y = -2.55
    model.traverse((o) => {
      const n = o.name.replace(/_/g, ' ')
      if (n === 'Harvest beam' || n === 'Melt glow disc' || n === 'Umbilical hose') o.visible = false
    })
    g.add(model)
    for (const sx of [-1, 1]) {
      const spin = new THREE.Group()
      spin.position.set(sx * 0.8, 1.22, 0)
      model.add(spin)
      const mine: THREE.Object3D[] = []
      model.traverse((o) => { if (o.name.replace(/_/g, ' ').startsWith(`Fan blade ${sx} `)) mine.push(o) })
      mine.forEach((b) => spin.attach(b))
      blades.push(spin)
    }
  }, undefined, () => {})
  return { group: g, blades }
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
      object.geometry.dispose()
      const material = object.material as THREE.Material | THREE.Material[]
      if (Array.isArray(material)) material.forEach((m) => m.dispose())
      else material.dispose()
    }
  })
}

type Burst = { spawn: (origin: THREE.Vector3, color: THREE.Color, count: number, speed: number) => void; tick: (dt: number) => void }

function makeBursts(scene: THREE.Scene): Burst {
  const CAP = 420
  const positions = new Float32Array(CAP * 3)
  const colors = new Float32Array(CAP * 3)
  const velocities = new Float32Array(CAP * 3)
  const life = new Float32Array(CAP)
  for (let i = 0; i < CAP; i++) positions[i * 3 + 1] = -999
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.14, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }))
  points.frustumCulled = false
  scene.add(points)
  let cursor = 0
  return {
    spawn(origin, color, count, speed) {
      for (let n = 0; n < count; n++) {
        const i = cursor
        cursor = (cursor + 1) % CAP
        positions[i * 3] = origin.x
        positions[i * 3 + 1] = origin.y
        positions[i * 3 + 2] = origin.z
        const theta = Math.random() * Math.PI * 2
        const phi = Math.acos(2 * Math.random() - 1)
        const s = speed * (0.35 + Math.random() * 0.85)
        velocities[i * 3] = Math.sin(phi) * Math.cos(theta) * s
        velocities[i * 3 + 1] = Math.sin(phi) * Math.sin(theta) * s
        velocities[i * 3 + 2] = Math.cos(phi) * s
        colors[i * 3] = color.r
        colors[i * 3 + 1] = color.g
        colors[i * 3 + 2] = color.b
        life[i] = 0.4 + Math.random() * 0.45
      }
      ;(geo.attributes.color as THREE.BufferAttribute).needsUpdate = true
    },
    tick(dt) {
      let any = false
      for (let i = 0; i < CAP; i++) {
        if (life[i] <= 0) continue
        any = true
        life[i] -= dt
        if (life[i] <= 0) {
          positions[i * 3 + 1] = -999
          continue
        }
        positions[i * 3] += velocities[i * 3] * dt
        positions[i * 3 + 1] += velocities[i * 3 + 1] * dt
        positions[i * 3 + 2] += velocities[i * 3 + 2] * dt
        velocities[i * 3 + 1] -= 2.2 * dt
      }
      if (any) (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true
    },
  }
}

export function GameCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mode = useGameStore((state) => state.mode)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12

    const pmrem = new THREE.PMREMGenerator(renderer)
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture

    const scene = new THREE.Scene()
    scene.environment = envTexture
    scene.environmentIntensity = 0.45
    const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 1500)

    const composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(640, 1136), 0.55, 0.55, 0.82)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())

    const resize = () => {
      const width = canvas.clientWidth || 1
      const height = canvas.clientHeight || 1
      renderer.setSize(width, height, false)
      composer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    resize()
    window.addEventListener('resize', resize)

    let tickScene: (t: number, dt: number) => void = () => {}
    const cleanupFns: (() => void)[] = []

    if (mode === 'SURFACE') {
      const state = useGameStore.getState()
      // Per-planet surface backdrop (Will, 2026-11-29): the region
      // you are standing in, behind the 3D terrain and the HUD,
      // with the fog tinted to match it.
      const SURFACE_VIEWS: Record<string, { img: string; fog: number }> = {
        'Lyra Prime': { img: '/surface-lyra.jpg', fog: 0x1e130a },
        'Kestrel Reach': { img: '/surface-kestrel.jpg', fog: 0x0d1a24 },
        'Vela Drift': { img: '/surface-vela.jpg', fog: 0x1c1810 },
        'Orison': { img: '/surface-orison.jpg', fog: 0x160e22 },
      }
      const view = SURFACE_VIEWS[state.currentPlanet] ?? SURFACE_VIEWS['Lyra Prime']
      scene.background = new THREE.Color(view.fog)
      scene.fog = new THREE.FogExp2(view.fog, 0.010)
      new THREE.TextureLoader().load(view.img, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace
        scene.background = tex
      })
      camera.position.set(0, 2.7, 8.2)
      camera.lookAt(0, 1.15, 0)

      scene.add(new THREE.HemisphereLight(0x93a7c9, 0x2e2119, 0.85))
      const sun = new THREE.DirectionalLight(0xffe3c0, 1.6)
      sun.position.set(-14, 20, 8)
      scene.add(sun)

      // A gridded plane, NOT a circle: CircleGeometry has no interior
      // vertices (center + rim only), so the displaced hills existed
      // only in groundHeight() while the mesh rendered as a flat fan —
      // the pilot sank knee-deep wherever the formula rose above the
      // fan (Will, 2026-11-29). The grid is displaced by the same
      // formula groundHeight() samples, so mesh and math agree.
      const groundGeo = new THREE.PlaneGeometry(190, 190, 108, 108)
      const positions = groundGeo.attributes.position
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i)
        const y = positions.getY(i)
        const d = Math.hypot(x, y)
        const lift = d < 4 ? 0 : Math.sin(x * 0.32) * Math.cos(y * 0.27) * 0.55 + Math.sin(x * 0.09 + y * 0.13) * 1.15
        positions.setZ(i, lift * Math.min(1, d / 14))
      }
      groundGeo.computeVertexNormals()
      const ground = new THREE.Mesh(
        groundGeo,
        new THREE.MeshStandardMaterial({ color: GROUND_COLORS[state.currentPlanet], map: makeIceTexture(), roughness: 0.9, metalness: 0.02, flatShading: true }),
      )
      ground.rotation.x = -Math.PI / 2
      scene.add(ground)

      // The resource: cyan glow inside the ice, never crystal chunks.
      const crystalMat = new THREE.MeshStandardMaterial({ color: 0x0b2b30, emissive: 0x36e6f0, emissiveIntensity: 2.1, roughness: 0.3 })
      for (let i = 0; i < 26; i++) {
        const size = i < 5 ? 0.34 : 0.13 + ((i * 37) % 10) / 55
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(size), crystalMat)
        const angle = i * 2.39996
        const radius = 2.5 + ((i * 53) % 26)
        crystal.position.set(Math.cos(angle) * radius, size * 0.55, Math.sin(angle) * radius - 3)
        crystal.rotation.set(i * 0.7, i * 1.3, 0)
        scene.add(crystal)
      }

      const rockMat = new THREE.MeshStandardMaterial({ color: 0x5b5147, roughness: 0.95, flatShading: true })
      for (let i = 0; i < 18; i++) {
        const size = 0.25 + ((i * 29) % 10) / 16
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(size), rockMat)
        const angle = i * 1.93 + 0.6
        const radius = 3.5 + ((i * 41) % 30)
        rock.position.set(Math.cos(angle) * radius, size * 0.5, Math.sin(angle) * radius - 2)
        rock.rotation.set(i, i * 2.1, i * 0.4)
        scene.add(rock)
      }

      // Broken ice, from the drone photo: pale shards scattered across
      // the flats, tilted where the sheet cracked.
      const shardMat = new THREE.MeshStandardMaterial({ color: 0xa8d8e8, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true })
      for (let i = 0; i < 26; i++) {
        const h = 0.5 + ((i * 31) % 10) / 14
        const shard = new THREE.Mesh(new THREE.ConeGeometry(0.16 + ((i * 17) % 10) / 42, h, 5), shardMat)
        const angle = i * 2.7 + 1.1
        const radius = 3 + ((i * 47) % 29)
        const sx = Math.cos(angle) * radius
        const sz = Math.sin(angle) * radius - 2
        shard.position.set(sx, h * 0.32, sz)
        shard.rotation.set(((i * 13) % 10) / 22, i * 1.7, ((i * 7) % 10) / 26)
        scene.add(shard)
      }

      // Terrain pass (Will, 2026-11-30 — "make it fancier"):
      // horizon ridge silhouettes in the fog, glowing fissures
      // cracked through the ice, tilted pressure slabs, and ground
      // sparkle — the flats stop reading as an empty stage.
      const ridgeMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(GROUND_COLORS[state.currentPlanet]).multiplyScalar(0.5), roughness: 1, flatShading: true })
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + ((i * 37) % 10) / 22
        const r = 46 + ((i * 53) % 22)
        const h = 5 + ((i * 29) % 9)
        const ridge = new THREE.Mesh(new THREE.ConeGeometry(6 + ((i * 41) % 8), h, 5), ridgeMat)
        const rx = Math.cos(a) * r
        const rz = Math.sin(a) * r
        ridge.position.set(rx, groundHeight(rx, rz) + h * 0.32, rz)
        ridge.rotation.y = i * 1.7
        ridge.scale.z = 0.55
        scene.add(ridge)
      }
      const fissureMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false })
      for (let i = 0; i < 7; i++) {
        let fx = Math.cos(i * 2.13 + 0.8) * (6 + ((i * 31) % 12))
        let fz = Math.sin(i * 2.13 + 0.8) * (6 + ((i * 31) % 12)) - 2
        let fa = i * 1.37 + 0.5
        for (let sgm = 0; sgm < 4; sgm++) {
          const len = 1.1 + ((i * 17 + sgm * 13) % 10) / 8
          const mx = fx + Math.cos(fa) * len / 2
          const mz = fz - Math.sin(fa) * len / 2
          const seg = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, 0.09 + ((sgm * 7) % 5) / 60), fissureMat)
          seg.rotation.y = fa
          seg.position.set(mx, groundHeight(mx, mz) + 0.05, mz)
          scene.add(seg)
          fx += Math.cos(fa) * len
          fz -= Math.sin(fa) * len
          fa += (((i + sgm) * 23) % 10 - 5) / 9
        }
      }
      // Pressure plates, second take (Will, 2026-11-30: the box
      // slabs "look egh" — big rectangles read as crates, not ice).
      // Each plate is an irregular polygon extruded with a bevel:
      // cracked-off edges, uneven outline, no two alike.
      const slabMats = [
        new THREE.MeshStandardMaterial({ color: 0x9fd3e2, roughness: 0.3, metalness: 0.05, flatShading: true }),
        new THREE.MeshStandardMaterial({ color: 0x7fb8cc, roughness: 0.38, metalness: 0.05, flatShading: true }),
      ]
      const makePlate = (i: number, baseR: number) => {
        const shape = new THREE.Shape()
        const verts = 6 + (i % 3)
        for (let v = 0; v < verts; v++) {
          const va = (v / verts) * Math.PI * 2
          const vr = baseR * (0.55 + (((i * 31 + v * 47) % 10) / 10) * 0.65)
          const px = Math.cos(va) * vr
          const py = Math.sin(va) * vr
          if (v === 0) shape.moveTo(px, py)
          else shape.lineTo(px, py)
        }
        shape.closePath()
        const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.13 + ((i * 19) % 10) / 55, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.07, bevelSegments: 1 })
        geo.rotateX(-Math.PI / 2)
        return new THREE.Mesh(geo, slabMats[i % 2])
      }
      for (let i = 0; i < 12; i++) {
        const a = i * 2.35 + 0.4
        const r = 9 + ((i * 43) % 24)
        const sx = Math.cos(a) * r
        const sz = Math.sin(a) * r - 2
        const plate = makePlate(i, 0.85 + ((i * 19) % 10) / 9)
        plate.position.set(sx, groundHeight(sx, sz) + 0.08, sz)
        plate.rotation.set(((i * 11) % 10) / 30 - 0.16, i * 1.31, ((i * 7) % 10) / 34 - 0.14)
        scene.add(plate)
        // A smaller broken-off companion plate beside the big ones.
        if (i % 3 === 0) {
          const chip = makePlate(i + 40, 0.4 + ((i * 13) % 10) / 22)
          chip.position.set(sx + 1.3, groundHeight(sx + 1.3, sz + 0.6) + 0.06, sz + 0.6)
          chip.rotation.set(0.1, i * 2.3, -0.08)
          scene.add(chip)
        }
      }
      const sparkCount = 240
      const sparkPos = new Float32Array(sparkCount * 3)
      for (let i = 0; i < sparkCount; i++) {
        const a = i * 2.39996 + 0.7
        const r = 3 + ((i * 61) % 40)
        const sx = Math.cos(a) * r
        const sz = Math.sin(a) * r - 2
        sparkPos[i * 3] = sx
        sparkPos[i * 3 + 1] = groundHeight(sx, sz) + 0.06
        sparkPos[i * 3 + 2] = sz
      }
      const sparkGeo = new THREE.BufferGeometry()
      sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3))
      const sparkMat = new THREE.PointsMaterial({ color: 0xeaf7ff, size: 0.09, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })
      scene.add(new THREE.Points(sparkGeo, sparkMat))

      // The Starship, landed — she towers over the site, as she should.
      const ship = buildStarship()
      ship.position.set(-11.5, groundHeight(-11.5, -20.5) - 0.2, -20.5)
      ship.rotation.y = 0.55
      scene.add(ship)

      const pilot = buildPilot()
      pilot.position.set(0.9, 0, 2.4)
      pilot.rotation.y = -0.35
      scene.add(pilot)

      // Mineable deposits (Will, 2026-11-29: MINE was a stub that just
      // bumped counters — now real nodes in the world: walk up to one,
      // press MINE, it's harvested, and a new one seeds elsewhere).
      type Deposit = { mesh: THREE.Mesh; ring: THREE.Mesh; kind: 'rock' | 'crystal' }
      const deposits: Deposit[] = []
      const depRockGeo = new THREE.DodecahedronGeometry(0.55)
      const depRockMat = new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.9, flatShading: true })
      const depCrysGeo = new THREE.OctahedronGeometry(0.6)
      const depCrysMat = new THREE.MeshStandardMaterial({ color: 0x9ff5e2, emissive: 0x1d7a68, emissiveIntensity: 0.9, roughness: 0.25, flatShading: true })
      const seedDeposit = (kind: 'rock' | 'crystal') => {
        const a = Math.random() * Math.PI * 2
        const r = 7 + Math.random() * 24
        const x = Math.cos(a) * r
        const z = Math.sin(a) * r
        const mesh = new THREE.Mesh(kind === 'rock' ? depRockGeo : depCrysGeo, kind === 'rock' ? depRockMat : depCrysMat)
        mesh.position.set(x, groundHeight(x, z) + 0.55, z)
        mesh.rotation.y = Math.random() * Math.PI
        scene.add(mesh)
        // A pulsing ground ring marks mineable deposits so they read
        // as targets, not scenery (playtesters kept mining beside
        // decorative rocks and seeing nothing happen to them).
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.85, 1.08, 32),
          new THREE.MeshBasicMaterial({ color: kind === 'crystal' ? 0x53ffd9 : 0xffc46b, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
        )
        ring.rotation.x = -Math.PI / 2
        ring.position.set(x, groundHeight(x, z) + 0.07, z)
        scene.add(ring)
        deposits.push({ mesh, ring, kind })
      }
      for (let i = 0; i < 10; i++) seedDeposit(i % 3 === 2 ? 'crystal' : 'rock')

      // Laser mining (Will, 2026-11-29): MINE fires a beam from the
      // pilot at the deposit, which shatters into shards that bounce
      // on the ice — the yield pays out as it breaks apart.
      type Beam = { group: THREE.Group; dieAt: number }
      const beams: Beam[] = []
      type Shard = { mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3; dieAt: number }
      const shards: Shard[] = []
      const fireLaser = (to: THREE.Vector3) => {
        const from = new THREE.Vector3(pilot.position.x, pilot.position.y + 1.25, pilot.position.z)
        const dir = to.clone().sub(from)
        const len = dir.length()
        const group = new THREE.Group()
        const core = new THREE.Mesh(
          new THREE.CylinderGeometry(0.02, 0.02, len, 6),
          new THREE.MeshBasicMaterial({ color: 0xeaffff, transparent: true, opacity: 0.95 }),
        )
        const halo = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.055, len, 6),
          new THREE.MeshBasicMaterial({ color: 0x53e9ff, transparent: true, opacity: 0.35 }),
        )
        group.add(halo, core)
        group.position.copy(from).addScaledVector(dir, 0.5)
        group.lookAt(to)
        group.rotateX(Math.PI / 2)
        scene.add(group)
        beams.push({ group, dieAt: performance.now() + 800 })
      }
      const shatter = (dep: Deposit) => {
        const kind = dep.kind
        const pos = dep.mesh.position.clone()
        scene.remove(dep.mesh)
        scene.remove(dep.ring)
        for (let i = 0; i < 7; i++) {
          const s = new THREE.Mesh(kind === 'rock' ? depRockGeo : depCrysGeo, kind === 'rock' ? depRockMat : depCrysMat)
          s.scale.setScalar(0.3 + Math.random() * 0.3)
          s.position.copy(pos)
          scene.add(s)
          shards.push({
            mesh: s,
            vel: new THREE.Vector3((Math.random() - 0.5) * 3.2, 2.2 + Math.random() * 1.6, (Math.random() - 0.5) * 3.2),
            spin: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
            dieAt: performance.now() + 1500,
          })
        }
      }

      // Ground laser reach (Will, 2026-11-30): 5.5 m was too
      // stingy — at 10 m the pilot can work a patch of deposits
      // without repositioning for every rock.
      const MINE_RANGE = 10
      let mineDisposed = false
      const onMine = () => {
        let best: Deposit | null = null
        let bestD = Infinity
        for (const d of deposits) {
          const dist = Math.hypot(d.mesh.position.x - pilot.position.x, d.mesh.position.z - pilot.position.z)
          if (dist < bestD) { bestD = dist; best = d }
        }
        if (best && bestD <= MINE_RANGE) {
          const kind = best.kind
          const target = best
          deposits.splice(deposits.indexOf(best), 1)
          pilot.rotation.y = Math.atan2(target.mesh.position.x - pilot.position.x, target.mesh.position.z - pilot.position.z)
          gameAudio.zap()
          fireLaser(target.mesh.position.clone().setY(target.mesh.position.y + 0.1))
          window.setTimeout(() => {
            if (mineDisposed) return
            shatter(target)
            window.dispatchEvent(new CustomEvent('starlance:mined', { detail: kind }))
            window.setTimeout(() => { if (!mineDisposed) seedDeposit(kind) }, 4000)
          }, 380)
        } else {
          window.dispatchEvent(new CustomEvent('starlance:mine-miss', { detail: Math.round(bestD) }))
        }
      }
      window.addEventListener('starlance:mine', onMine)
      cleanupFns.push(() => { mineDisposed = true; window.removeEventListener('starlance:mine', onMine) })

      // Sorn, ported from v1 — he keeps near the ship, watching the pilot.
      let sorn: THREE.Group | null = null
      new GLTFLoader().load('/models/sorn.glb', (gltf) => {
        sorn = gltf.scene
        sorn.scale.setScalar(0.94)
        sorn.position.set(-4.4, groundHeight(-4.4, -11), -11)
        scene.add(sorn)
      }, undefined, () => {})

      // Thaw, the tethered melt drone (named by Will, 2026-11-30):
      // laser down, hose down, melt pool glowing. She lives in the
      // bay until the Captain deploys her (cab button or voice) —
      // the deploy video plays, then she appears here at work. The
      // tick below reads thawDeployed from the store every frame.
      const droneBase = new THREE.Vector3(6.5, groundHeight(6.5, -7.5) + 3.1, -7.5)
      const { group: drone, blades: droneBlades } = buildDrone()
      drone.position.copy(droneBase)
      drone.rotation.y = -0.4
      drone.visible = false
      scene.add(drone)
      const beamMat = new THREE.MeshBasicMaterial({ color: 0xcfefff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false })
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.065, 3.0, 8, 1, true), beamMat)
      beam.position.set(0, -2.1, 0.3)
      drone.add(beam)
      const hoseCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.6, -0.15),
        new THREE.Vector3(0.35, -1.5, 0.2),
        new THREE.Vector3(0.8, -2.3, 0.6),
        new THREE.Vector3(1.0, -3.05, 0.95),
      ])
      const hose = new THREE.Mesh(
        new THREE.TubeGeometry(hoseCurve, 20, 0.07, 8),
        new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.7, metalness: 0.3 }),
      )
      drone.add(hose)
      // Tapered vacuum nozzle (Will, 2026-11-30 — matched to his
      // deploy video): the hose ends in a cone that necks down from
      // the hose and flares out to the suction mouth, aimed along
      // the hose's end tangent so it kisses the melt pool.
      const hoseEnd = hoseCurve.getPoint(1)
      const hoseTan = hoseCurve.getTangent(1).normalize()
      const nozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.21, 0.42, 12, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide }),
      )
      nozzle.position.copy(hoseEnd).addScaledVector(hoseTan, 0.1)
      nozzle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hoseTan.clone().negate())
      drone.add(nozzle)
      const poolMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false })
      const pool = new THREE.Mesh(new THREE.CircleGeometry(1.25, 24), poolMat)
      pool.rotation.x = -Math.PI / 2
      pool.position.set(droneBase.x, groundHeight(droneBase.x, droneBase.z) + 0.04, droneBase.z + 0.3)
      pool.visible = false
      scene.add(pool)

      // Walking: the left stick moves the pilot across the terrain and the
      // camera trails behind. Ground height mirrors the displaced circle
      // geometry above (world z = -geometry y).
      function groundHeight(wx: number, wz: number) {
        const d = Math.hypot(wx, wz)
        if (d < 4) return 0
        const lift = Math.sin(wx * 0.32) * Math.cos(wz * 0.27) * 0.55 + Math.sin(wx * 0.09 - wz * 0.13) * 1.15
        return lift * Math.min(1, d / 14)
      }
      const angleLerp = (a: number, b: number, k: number) => {
        let d = (b - a) % (Math.PI * 2)
        if (d > Math.PI) d -= Math.PI * 2
        if (d < -Math.PI) d += Math.PI * 2
        return a + d * k
      }
      let camYaw = -0.15
      let camPitch = 0.22
      let camDist = 7.5
      let walkPhase = 0
      let strideAmp = 0
      let hopY = 0
      let hopV = 0
      // Jump feel (Will, 2026-11-29): a crouch before liftoff, a
      // tucked pose in the air, a knee-bend absorb on landing — and
      // gravity depends on the world: little Lyra bounces, heavy
      // Orison thuds.
      let jumpPhase: 'ground' | 'crouch' | 'air' | 'land' = 'ground'
      let phaseT = 0
      const GRAVITY: Record<PlanetName, number> = { 'Lyra Prime': 0.5, 'Kestrel Reach': 0.75, 'Vela Drift': 1, 'Orison': 1.3 }
      const onJump = () => { if (jumpPhase === 'ground') { jumpPhase = 'crouch'; phaseT = 0 } }
      window.addEventListener('starlance:jump', onJump)
      cleanupFns.push(() => window.removeEventListener('starlance:jump', onJump))
      const camTarget = new THREE.Vector3()

      // Pinch zoom (Will, 2026-11-29): two fingers on the open canvas
      // spread to zoom in, pinch together to pull back; the distance
      // persists when the fingers lift and normal control resumes.
      // Mouse wheel does the same on desktop. Touches that start on a
      // stick or a button are not pinch fingers.
      const pinchPointers = new Map<number, { x: number; y: number }>()
      let pinchDist = 0
      const pinchPair = () => [...pinchPointers.values()] as [{ x: number; y: number }, { x: number; y: number }]
      const onPinchDown = (e: PointerEvent) => {
        if ((e.target as HTMLElement | null)?.closest?.('button, a, input, textarea, form, [data-stick]')) return
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pinchPointers.size === 2) {
          const [a, b] = pinchPair()
          pinchDist = Math.hypot(a.x - b.x, a.y - b.y)
        }
      }
      const onPinchMove = (e: PointerEvent) => {
        if (!pinchPointers.has(e.pointerId)) return
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pinchPointers.size === 2 && pinchDist > 0) {
          const [a, b] = pinchPair()
          const d = Math.hypot(a.x - b.x, a.y - b.y)
          if (d > 0) {
            camDist = THREE.MathUtils.clamp(camDist * (pinchDist / d), 3, 14)
            pinchDist = d
          }
        }
      }
      const onPinchUp = (e: PointerEvent) => {
        pinchPointers.delete(e.pointerId)
        if (pinchPointers.size < 2) pinchDist = 0
      }
      const onWheelZoom = (e: WheelEvent) => {
        camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.01, 3, 14)
      }
      window.addEventListener('pointerdown', onPinchDown)
      window.addEventListener('pointermove', onPinchMove)
      window.addEventListener('pointerup', onPinchUp)
      window.addEventListener('pointercancel', onPinchUp)
      window.addEventListener('wheel', onWheelZoom, { passive: true })
      cleanupFns.push(() => {
        window.removeEventListener('pointerdown', onPinchDown)
        window.removeEventListener('pointermove', onPinchMove)
        window.removeEventListener('pointerup', onPinchUp)
        window.removeEventListener('pointercancel', onPinchUp)
        window.removeEventListener('wheel', onWheelZoom)
      })

      tickScene = (t, dt) => {
        const sL = flightInput.stickL
        const fwdX = -Math.sin(camYaw)
        const fwdZ = -Math.cos(camYaw)
        const rightX = Math.cos(camYaw)
        const rightZ = -Math.sin(camYaw)
        let mx = 0
        let mz = 0
        if (sL.active) {
          mx = rightX * sL.x + fwdX * sL.y
          mz = rightZ * sL.x + fwdZ * sL.y
        }
        const moving = Math.hypot(mx, mz) > 0.12
        if (moving) {
          pilot.position.x += mx * 5.6 * dt
          pilot.position.z += mz * 5.6 * dt
          const r = Math.hypot(pilot.position.x, pilot.position.z)
          if (r > 34) {
            pilot.position.x *= 34 / r
            pilot.position.z *= 34 / r
          }
          pilot.rotation.y = angleLerp(pilot.rotation.y, Math.atan2(mx, mz), 1 - Math.exp(-dt * 10))
        }
        phaseT += dt
        if (jumpPhase === 'crouch' && phaseT >= 0.12) { jumpPhase = 'air'; phaseT = 0; hopV = 6.5 }
        if (jumpPhase === 'air') {
          hopY += hopV * dt
          hopV -= 16 * (GRAVITY[useGameStore.getState().currentPlanet] ?? 1) * dt
          if (hopY <= 0) { hopY = 0; hopV = 0; jumpPhase = 'land'; phaseT = 0 }
        }
        if (jumpPhase === 'land' && phaseT >= 0.24) jumpPhase = 'ground'
        const bob = moving ? Math.abs(Math.sin(t * 10)) * 0.06 : Math.abs(Math.sin(t * 0.9)) * 0.03
        pilot.position.y = groundHeight(pilot.position.x, pilot.position.z) + bob + hopY
        // Walk cycle on the procedural rig: legs swing from the hips,
        // knees fold as each leg comes forward, arms counter-swing
        // with a bent elbow (Will, 2026-11-29 — stiff limbs read as a
        // toy soldier). Amplitude eases in/out so stops don't snap.
        const rig = pilot.userData.rig as PilotRig | undefined
        if (rig) {
          strideAmp += ((moving && jumpPhase === 'ground' ? 1 : 0) - strideAmp) * (1 - Math.exp(-dt * 8))
          if (moving) walkPhase += dt * 9.2
          const a = strideAmp
          const ph = walkPhase
          // A touch of body roll with the stride — from behind (the
          // follow camera's usual view) the stride is in the depth
          // plane and reads as gliding without it (playtest note).
          pilot.rotation.z = Math.sin(ph) * 0.05 * a
          rig.hipL.rotation.x = -Math.sin(ph) * 0.55 * a
          rig.hipR.rotation.x = Math.sin(ph) * 0.55 * a
          rig.kneeL.rotation.x = 0.03 + (0.05 + Math.max(0, Math.sin(ph - 0.55)) * 0.9) * a
          rig.kneeR.rotation.x = 0.03 + (0.05 + Math.max(0, Math.sin(ph + Math.PI - 0.55)) * 0.9) * a
          rig.shL.rotation.x = Math.sin(ph) * 0.38 * a
          rig.shR.rotation.x = -Math.sin(ph) * 0.38 * a
          rig.elL.rotation.x = -0.04 - (0.18 + Math.max(0, -Math.sin(ph)) * 0.3) * a
          rig.elR.rotation.x = -0.04 - (0.18 + Math.max(0, Math.sin(ph)) * 0.3) * a
          // Jump poses layered over the walk: the crouch and the
          // landing fold the knees deep and dip the body; airborne
          // tucks the legs on the way up, reaches on the way down.
          const crouchAmt = jumpPhase === 'crouch'
            ? Math.sin(Math.min(1, phaseT / 0.12) * Math.PI * 0.5)
            : jumpPhase === 'land' ? Math.max(0, 1 - phaseT / 0.24) : 0
          if (crouchAmt > 0) {
            rig.kneeL.rotation.x += crouchAmt * 1.25
            rig.kneeR.rotation.x += crouchAmt * 1.25
            rig.hipL.rotation.x += crouchAmt * -0.7
            rig.hipR.rotation.x += crouchAmt * -0.7
            pilot.position.y -= crouchAmt * 0.16
          }
          if (jumpPhase === 'air') {
            const rising = hopV > 0
            rig.kneeL.rotation.x += rising ? 0.85 : 0.3
            rig.kneeR.rotation.x += rising ? 0.72 : 0.26
            rig.hipL.rotation.x += rising ? -0.45 : -0.15
            rig.hipR.rotation.x += rising ? -0.4 : -0.12
            rig.shL.rotation.x += -0.45
            rig.shR.rotation.x += -0.45
          }
        }
        for (const d of deposits) {
          d.mesh.rotation.y += dt * 0.6
          d.mesh.position.y = groundHeight(d.mesh.position.x, d.mesh.position.z) + 0.55 + Math.sin(t * 1.7 + d.mesh.position.x) * 0.07
          ;(d.ring.material as THREE.MeshBasicMaterial).opacity = 0.38 + Math.sin(t * 3 + d.mesh.position.x) * 0.2
        }
        const nowMs = performance.now()
        for (let i = beams.length - 1; i >= 0; i--) {
          const b = beams[i]
          b.group.children.forEach((c) => { c.scale.x = 0.8 + Math.random() * 0.5; c.scale.z = 0.8 + Math.random() * 0.5 })
          if (nowMs > b.dieAt) { scene.remove(b.group); beams.splice(i, 1) }
        }
        for (let i = shards.length - 1; i >= 0; i--) {
          const s = shards[i]
          s.vel.y -= 9 * dt
          s.mesh.position.addScaledVector(s.vel, dt)
          s.mesh.rotation.x += s.spin.x * dt
          s.mesh.rotation.y += s.spin.y * dt
          const gy = groundHeight(s.mesh.position.x, s.mesh.position.z) + 0.15
          if (s.mesh.position.y < gy) { s.mesh.position.y = gy; s.vel.y *= -0.35; s.vel.x *= 0.7; s.vel.z *= 0.7 }
          if (nowMs > s.dieAt) { scene.remove(s.mesh); shards.splice(i, 1) }
        }
        surfaceState.pilotX = pilot.position.x
        surfaceState.pilotZ = pilot.position.z
        if (sorn) {
          sorn.position.y = groundHeight(sorn.position.x, sorn.position.z) + Math.abs(Math.sin(t * 0.8)) * 0.04
          const sdx = pilot.position.x - sorn.position.x
          const sdz = pilot.position.z - sorn.position.z
          if (Math.hypot(sdx, sdz) < 9) {
            sorn.rotation.y = angleLerp(sorn.rotation.y, Math.atan2(sdx, sdz), 1 - Math.exp(-dt * 3))
          }
        }
        const thawOut = useGameStore.getState().thawDeployed
        drone.visible = thawOut
        pool.visible = thawOut
        drone.position.y = droneBase.y + Math.sin(t * 1.25) * 0.12
        drone.rotation.y = -0.4 + Math.sin(t * 0.23) * 0.15
        droneBlades.forEach((b) => { b.rotation.y += dt * 28 })
        beamMat.opacity = 0.55 + Math.sin(t * 37) * 0.12 + Math.random() * 0.1
        sparkMat.opacity = 0.5 + Math.sin(t * 2.9) * 0.25
        poolMat.opacity = 0.26 + Math.sin(t * 2.4) * 0.08
        pool.scale.setScalar(1 + Math.sin(t * 2.4) * 0.05)
        pilot.rotation.z = moving ? Math.sin(t * 10) * 0.045 : 0
        // Right stick is the camera (Will, 2026-11-29): left stick
        // walks, right stick moves the head — yaw orbits, pitch
        // raises/lowers. No auto-trail behind the pilot anymore.
        const sR = flightInput.stickR
        if (sR.active) {
          camYaw -= sR.x * dt * 2.8
          // Push UP to look UP: pitch drops, the camera sinks toward
          // the ice and the view tilts up at the pilot — and the ship
          // (Will, 2026-11-29: the camera only ever looked down).
          camPitch = THREE.MathUtils.clamp(camPitch - sR.y * dt * 1.6, -0.38, 1.05)
        }
        camTarget.set(
          pilot.position.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
          pilot.position.y + 1.7 + Math.sin(camPitch) * camDist,
          pilot.position.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist,
        )
        camera.position.lerp(camTarget, 1 - Math.exp(-dt * 4))
        // Never let the camera bury itself in a hillside at low pitch.
        const camFloor = groundHeight(camera.position.x, camera.position.z) + 0.45
        if (camera.position.y < camFloor) camera.position.y = camFloor
        camera.lookAt(pilot.position.x, pilot.position.y + 1.25, pilot.position.z)
      }
    } else if (mode === 'LAUNCH') {
      // BLASTOFF — ignition, liftoff, and the gravity turn: she rises
      // vertical, then pitches over toward the horizon as she climbs,
      // engines cut at MECO, and the fade hands over to FLIGHT.
      // Tap anywhere to skip.
      scene.background = new THREE.Color(0x04070d)
      scene.add(new THREE.HemisphereLight(0x8fb4d8, 0x1a2027, 0.7))
      const moon = new THREE.DirectionalLight(0xcfe4ff, 1.6)
      moon.position.set(-14, 22, 10)
      scene.add(moon)

      const starGeo = new THREE.BufferGeometry()
      const starPos = new Float32Array(900 * 3)
      for (let i = 0; i < 900; i++) {
        starPos[i * 3] = (Math.random() - 0.5) * 320
        starPos[i * 3 + 1] = Math.random() * 150 - 5
        starPos[i * 3 + 2] = (Math.random() - 0.5) * 320
      }
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
      scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdceaff, size: 0.55 })))

      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(70, 40),
        new THREE.MeshStandardMaterial({ color: 0x232a33, roughness: 1 }),
      )
      ground.rotation.x = -Math.PI / 2
      scene.add(ground)

      const ship = buildStarship()
      scene.add(ship)

      // The main engines burn here, and only here.
      const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa63d, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      const flame = new THREE.Mesh(new THREE.ConeGeometry(1.45, 9, 20, 1, true), flameMat)
      flame.rotation.x = Math.PI
      flame.visible = false
      ship.add(flame)
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff2cf, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      const core = new THREE.Mesh(new THREE.ConeGeometry(0.8, 5.5, 16, 1, true), coreMat)
      core.rotation.x = Math.PI
      core.visible = false
      ship.add(core)
      const glowMat = new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      const glowDisc = new THREE.Mesh(new THREE.CircleGeometry(13, 28), glowMat)
      glowDisc.rotation.x = -Math.PI / 2
      glowDisc.position.y = 0.05
      scene.add(glowDisc)

      const fadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false })
      const fade = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), fadeMat)
      fade.position.z = -2
      camera.add(fade)
      scene.add(camera)
      camera.position.set(26, 9, 38)

      // The Veo blastoff film plays over this scene and owns the
      // transition to FLIGHT (its onEnded / tap). This 3D sequence is
      // the understudy — it runs the same beats behind the film.
      let launchT = 0

      tickScene = (t, dt) => {
        launchT += dt
        const T = launchT
        const ignite = THREE.MathUtils.smoothstep(T, 0.1, 0.9)
        const climb = Math.pow(Math.max(0, T - 0.9), 1.6) * 4.4
        const turn = THREE.MathUtils.smoothstep(T, 2.4, 6.4) * 1.15
        ship.position.y = climb
        ship.position.z = -Math.pow(Math.max(0, T - 2.4), 2) * 2.7
        ship.rotation.x = -turn
        const meco = T > 6.2 ? Math.max(0, 1 - (T - 6.2) * 2.2) : 1
        const fs = ignite * meco
        flame.visible = fs > 0.02
        core.visible = flame.visible
        const flick = 0.85 + Math.random() * 0.25
        flame.scale.set(0.7 + fs * 0.5, Math.max(0.001, fs * flick), 0.7 + fs * 0.5)
        flame.position.y = 2.3 - 4.5 * flame.scale.y
        core.scale.set(0.8 + fs * 0.3, Math.max(0.001, fs * flick), 0.8 + fs * 0.3)
        core.position.y = 2.3 - 2.75 * core.scale.y
        glowMat.opacity = 0.5 * ignite * Math.max(0, 1 - climb / 52)
        const shake = T > 0.1 && T < 2.8 ? (Math.random() - 0.5) * 0.07 * ignite : 0
        camera.position.set(26 - Math.min(12, Math.max(0, T - 2) * 2.4) + shake, 9 + Math.min(20, climb * 0.22), 38)
        camera.lookAt(ship.position.x, ship.position.y + 18 - turn * 8, ship.position.z - turn * 12)
        fadeMat.opacity = THREE.MathUtils.smoothstep(T, 6.6, 7.4)
      }
    } else {
      // FLIGHT — a Star Fox-style rail run. The course streams at the ship;
      // the pilot steers inside the frame, dodges, shoots, and threads rings.
      // In SHIP mode the same scene idles as the backdrop behind the panel.
      const combat = mode === 'FLIGHT'
      scene.background = new THREE.Color(0x030609)
      scene.fog = new THREE.Fog(0x030609, 60, 240)
      camera.position.set(0, 2.1, 7.6)

      scene.add(new THREE.AmbientLight(0x8899bb, 0.45))
      const key = new THREE.DirectionalLight(0xfff1d6, 2.2)
      key.position.set(6, 9, 5)
      scene.add(key)
      const rim = new THREE.DirectionalLight(0x6fb7d9, 0.9)
      rim.position.set(-7, 3, -6)
      scene.add(rim)

      // Stars
      const starCount = 1300
      const starPositions = new Float32Array(starCount * 3)
      const starColors = new Float32Array(starCount * 3)
      const palette = [new THREE.Color(0xffffff), new THREE.Color(0xcfe9ff), new THREE.Color(0xffe9c9)]
      for (let i = 0; i < starCount; i++) {
        starPositions[i * 3] = (Math.random() - 0.5) * 260
        starPositions[i * 3 + 1] = (Math.random() - 0.5) * 170
        starPositions[i * 3 + 2] = 14 - Math.random() * 460
        const c = palette[i % 3]
        starColors[i * 3] = c.r
        starColors[i * 3 + 1] = c.g
        starColors[i * 3 + 2] = c.b
      }
      const starGeo = new THREE.BufferGeometry()
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3))
      starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3))
      const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 1.3, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.9 }))
      scene.add(stars)

      // No terrain in space. Below the ship is void and stars — the old
      // scrolling ground plane read as an ocean (Will, 2026-11-26).

      // Destination planet, growing as the store's distance closes.
      // Textured skin per world + a fresnel atmosphere shell (Will,
      // 2026-11-29 upgrade — no more flat billiard balls).
      const planetMats = {} as Record<PlanetName, THREE.MeshStandardMaterial>
      for (const n of Object.keys(PLANET_COLORS) as PlanetName[]) {
        planetMats[n] = new THREE.MeshStandardMaterial({ map: makePlanetTexture(n), roughness: 0.9, metalness: 0.02 })
      }
      const planet = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 48), planetMats[useGameStore.getState().currentPlanet])
      planet.userData.planet = useGameStore.getState().currentPlanet
      scene.add(planet)
      const glowMat = new THREE.ShaderMaterial({
        uniforms: { c: { value: new THREE.Color(PLANET_COLORS[useGameStore.getState().currentPlanet]) } },
        vertexShader: 'varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 c; varying vec3 vN; varying vec3 vP; void main(){ vec3 v = normalize(-vP); float f = pow(1.0 - abs(dot(normalize(vN), v)), 3.0); gl_FragColor = vec4(c, 1.0) * f * 1.5; }',
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const glow = new THREE.Mesh(new THREE.SphereGeometry(1.14, 48, 48), glowMat)
      planet.add(glow)
      const ringCv = document.createElement('canvas')
      ringCv.width = 256
      ringCv.height = 256
      const rg = ringCv.getContext('2d')!
      for (let r = 126; r > 84; r -= 2) {
        rg.beginPath()
        rg.arc(128, 128, r, 0, Math.PI * 2)
        rg.strokeStyle = `rgba(190, 215, 228, ${(0.10 + Math.random() * 0.30).toFixed(3)})`
        rg.lineWidth = 1.6
        rg.stroke()
      }
      const ringTex = new THREE.CanvasTexture(ringCv)
      const ringDisc = new THREE.Mesh(
        new THREE.RingGeometry(1.45, 2.15, 64),
        new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
      )
      ringDisc.rotation.x = Math.PI / 2.35
      planet.add(ringDisc)

      // The ship.
      const { group: ship, flame } = buildShip(true)
      ship.scale.setScalar(0.62)
      ship.position.set(0, 1.5, 0)
      // Lay the vertical Starship over into flight attitude, nose forward (-Z).
      ship.rotation.x = -Math.PI / 2.25
      scene.add(ship)

      // Propulsion truth (Will, 2026-11-26): the main engines are OFF in
      // flight — they burn in the blastoff sequence and nowhere else.
      // Steering and avoidance are cold-gas RCS work: short pale puffs
      // from the nozzle blocks.
      if (flame) flame.visible = false
      ship.traverse((o) => {
        const l = o as THREE.PointLight
        if (l.isPointLight) l.intensity = 0
      })
      type Puff = { mesh: THREE.Mesh; life: number; dir: THREE.Vector3 }
      const puffGeo = new THREE.ConeGeometry(0.09, 0.55, 8)
      const puffs: Puff[] = []
      for (let i = 0; i < 16; i++) {
        const m = new THREE.Mesh(
          puffGeo,
          new THREE.MeshBasicMaterial({ color: 0xe8f2f8, transparent: true, opacity: 0, depthWrite: false }),
        )
        m.visible = false
        ship.add(m)
        puffs.push({ mesh: m, life: 0, dir: new THREE.Vector3() })
      }
      let puffCooldown = 0
      const upAxis = new THREE.Vector3(0, 1, 0)
      const firePuffs = (side: number, vert: number) => {
        let fired = 0
        for (const p of puffs) {
          if (p.life > 0) continue
          const nose = fired % 2 === 0
          p.mesh.position.set(side * 0.68, nose ? 1.85 : -1.45, vert * 0.68)
          p.dir.set(side, 0, vert).normalize()
          p.mesh.quaternion.setFromUnitVectors(upAxis, p.dir)
          p.life = 0.26
          p.mesh.visible = true
          fired++
          if (fired >= 2) break
        }
      }

      const bursts = makeBursts(scene)

      // Damage flash, attached to the camera.
      const flash = new THREE.Mesh(
        new THREE.PlaneGeometry(4, 7),
        new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0, depthWrite: false }),
      )
      flash.position.set(0, 0, -1.2)
      camera.add(flash)
      scene.add(camera)
      let flashLevel = 0
      let shake = 0
      let invulnerableUntil = 0
      let strandedSent = false

      // Asteroid pool.
      // No asteroids (Will, 2026-11-26). The course is rings, laid out
      // in Sonic-style trails — lines, arcs, and sweeps to follow.
      type Ring = { mesh: THREE.Mesh; active: boolean; prevZ: number; scored: boolean }
      const rings: Ring[] = []
      const ringMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 1, roughness: 0.28, emissive: 0x553a08, emissiveIntensity: 1.1 })
      for (let i = 0; i < 16; i++) {
        const mesh = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.09, 12, 44), ringMat.clone())
        mesh.visible = false
        scene.add(mesh)
        rings.push({ mesh, active: false, prevZ: 0, scored: false })
      }
      let ringTimer = 1.5
      const spawnRingTrail = () => {
        const free = rings.filter((r) => !r.active)
        const count = Math.min(free.length, 5 + Math.floor(Math.random() * 3))
        if (count < 4) return
        const shape = Math.random()
        const sweepDir = Math.random() < 0.5 ? 1 : -1
        const x0 = (Math.random() - 0.5) * 3.2
        const y0 = 0.8 + Math.random() * 2.2
        const dx = (Math.random() - 0.5) * 0.8
        const dy = (Math.random() - 0.5) * 0.5
        for (let i = 0; i < count; i++) {
          const ring = free[i]
          const f = count > 1 ? i / (count - 1) : 0
          let x = x0 + dx * i
          let y = y0 + dy * i
          if (shape < 0.45) y += Math.sin(f * Math.PI) * 1.15
          else if (shape < 0.75) x += Math.sin(f * Math.PI) * 1.5 * sweepDir
          ring.active = true
          ring.scored = false
          ring.mesh.position.set(
            THREE.MathUtils.clamp(x, -3.6, 3.6),
            THREE.MathUtils.clamp(y, 0.25, 4.1),
            -175 - i * 8,
          )
          ring.prevZ = ring.mesh.position.z
          ring.mesh.visible = true
          ;(ring.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x553a08)
        }
      }

      // Hunter drones.
      type Drone = { group: THREE.Group; active: boolean; phase: number }
      const drones: Drone[] = []
      for (let i = 0; i < 5; i++) {
        const group = new THREE.Group()
        const core = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.46),
          new THREE.MeshStandardMaterial({ color: 0x23272e, metalness: 0.8, roughness: 0.4, flatShading: true }),
        )
        group.add(core)
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), new THREE.MeshBasicMaterial({ color: 0xff3524 }))
        eye.position.set(0, 0, 0.4)
        group.add(eye)
        const wingMat = new THREE.MeshStandardMaterial({ color: 0x39404a, metalness: 0.8, roughness: 0.5 })
        const wl = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.3), wingMat)
        wl.position.x = -0.6
        group.add(wl)
        const wr = wl.clone()
        wr.position.x = 0.6
        group.add(wr)
        group.visible = false
        scene.add(group)
        drones.push({ group, active: false, phase: Math.random() * 6 })
      }
      // Laser pool.
      type Beam = { mesh: THREE.Mesh; life: number; side: number }
      const beams: Beam[] = []
      const beamMat = new THREE.MeshBasicMaterial({ color: 0x7df3ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
      for (let i = 0; i < 10; i++) {
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 30, 6), beamMat)
        mesh.rotation.x = Math.PI / 2
        mesh.visible = false
        scene.add(mesh)
        beams.push({ mesh, life: 0, side: 0 })
      }
      let beamCursor = 0
      let fireCooldown = 0

      // Pointer control: hold to steer and fire; release and the ship
      // keeps drifting on its velocity (RCS — no recentering).
      let pointerHeld = false
      let targetX = 0
      let targetY = 1.6
      const shipVel = new THREE.Vector2(0, 0)
      const onDown = (e: PointerEvent) => {
        // Touches that land on HUD controls (sticks, buttons) are not steering.
        if ((e.target as HTMLElement | null)?.closest?.('button, a, input, textarea, form, [data-stick]')) return
        pointerHeld = true
        targetX = THREE.MathUtils.clamp(((e.clientX / window.innerWidth) * 2 - 1) * 3.4, -3.4, 3.4)
        targetY = THREE.MathUtils.clamp(2.0 - ((e.clientY / window.innerHeight) * 2 - 1) * 1.8, 0.1, 3.9)
      }
      const onMove = (e: PointerEvent) => {
        if (!pointerHeld) return
        targetX = THREE.MathUtils.clamp(((e.clientX / window.innerWidth) * 2 - 1) * 3.4, -3.4, 3.4)
        targetY = THREE.MathUtils.clamp(2.0 - ((e.clientY / window.innerHeight) * 2 - 1) * 1.8, 0.1, 3.9)
      }
      const onUp = () => {
        pointerHeld = false
      }
      if (combat) {
        window.addEventListener('pointerdown', onDown)
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onUp)
        cleanupFns.push(() => {
          window.removeEventListener('pointerdown', onDown)
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
        })
      }

      // Tilt steering: lean the phone to fly. Neutral pitch is captured on
      // the first reading of the run; fresh sensor data overrides the pointer.
      const tilt = { x: 0, y: 0, seen: 0, neutralBeta: null as number | null }
      const onTilt = (e: DeviceOrientationEvent) => {
        if (e.gamma === null || e.beta === null) return
        if (tilt.neutralBeta === null) tilt.neutralBeta = e.beta
        const dx = e.gamma
        const dy = e.beta - tilt.neutralBeta
        tilt.x = Math.abs(dx) < 3 ? 0 : THREE.MathUtils.clamp(dx / 22, -1, 1)
        tilt.y = Math.abs(dy) < 3 ? 0 : THREE.MathUtils.clamp(dy / 20, -1, 1)
        tilt.seen = performance.now()
      }
      if (combat) {
        window.addEventListener('deviceorientation', onTilt)
        cleanupFns.push(() => window.removeEventListener('deviceorientation', onTilt))
      }

      const hitColor = new THREE.Color(0xffa050)
      const goldColor = new THREE.Color(0xffcf6e)

      const fireLasers = (t: number) => {
        const s = useGameStore.getState()
        for (const side of [-0.55, 0.55]) {
          const beam = beams[beamCursor]
          beamCursor = (beamCursor + 1) % beams.length
          beam.mesh.position.set(ship.position.x + side, ship.position.y - 0.1, ship.position.z - 15)
          beam.mesh.visible = true
          beam.life = 0.07
          beam.side = side
        }
        // Nearest shootable target roughly along the aim line wins.
        let best: { idx: number; z: number } | null = null
        drones.forEach((drone, idx) => {
          if (!drone.active) return
          const p = drone.group.position
          if (p.z < -75 || p.z > -5) return
          if (Math.abs(p.x - ship.position.x) > 1.3) return
          if (Math.abs(p.y - ship.position.y) > 1.3) return
          if (!best || p.z > best.z) best = { idx, z: p.z }
        })
        if (!best) return
        const drone = drones[(best as { idx: number; z: number }).idx]
        bursts.spawn(drone.group.position, hitColor, 22, 5)
        drone.active = false
        drone.group.visible = false
        s.addHoldValue(120)
        void t
      }

      const damageShip = (amount: number, t: number) => {
        if (t < invulnerableUntil) return
        invulnerableUntil = t + 0.9
        flashLevel = 0.32
        shake = 0.55
        const s = useGameStore.getState()
        s.damageShield(amount)
        bursts.spawn(ship.position, hitColor, 16, 4)
        if (s.shield - amount <= 0 && !strandedSent) {
          strandedSent = true
          s.setMode('STRANDED')
        }
      }

      tickScene = (t, dt) => {
        const s = useGameStore.getState()
        const distance = s.distances[s.currentPlanet]
        const closeness = THREE.MathUtils.clamp(1 - distance / 2400, 0, 1)
        const speed = combat ? 19 + closeness * 8 : 4.5
        const spd = speed

        // RCS navigation (Will, 2026-11-29): thrust and drift — no
        // springs, no ease-to-target, no recentering. The inputs command
        // acceleration; velocity integrates and PERSISTS. Cut the input
        // and the ship keeps drifting until counter-thrust or the frame
        // edge stops it. The old ease-toward-target + recenter model
        // swam like a fish; this flies like a ship on cold gas.
        const sL = flightInput.stickL
        const sR = flightInput.stickR
        const stickDriving = sL.active && (Math.abs(sL.x) > 0.08 || Math.abs(sL.y) > 0.08)
        let thrustX = 0
        let thrustY = 0
        if (stickDriving) {
          thrustX = sL.x
          thrustY = sL.y
        } else if (pointerHeld) {
          // Proportional burn toward the held point — still inertial,
          // so it can overshoot and drift past; that's the feel.
          thrustX = THREE.MathUtils.clamp((targetX - ship.position.x) / 1.1, -1, 1)
          thrustY = THREE.MathUtils.clamp((targetY - ship.position.y) / 1.1, -1, 1)
        } else if (flightInput.tiltOn && performance.now() - tilt.seen < 1500) {
          // Tilt is the LAST resort, never above the finger: it defaults
          // ON, and on a phone the sensors stay "fresh" — ranked above
          // the pointer it kept thrusting after the finger lifted, from
          // wherever the hand happened to settle (Will, 2026-11-29).
          thrustX = tilt.x
          thrustY = tilt.y
        }
        const turn = sR.active ? sR.x : 0
        if (turn !== 0) thrustX = THREE.MathUtils.clamp(thrustX + turn, -1, 1)

        shipVel.x += thrustX * 15 * dt
        shipVel.y += thrustY * 15 * dt
        shipVel.multiplyScalar(Math.exp(-dt * 0.35))
        // Station-keeping: a slow creep reads as the ship wandering off
        // on its own — under a whisper of velocity with no burn, park it.
        if (thrustX === 0 && thrustY === 0 && shipVel.length() < 0.15) shipVel.set(0, 0)
        if (shipVel.length() > 5.2) shipVel.setLength(5.2)
        ship.position.x += shipVel.x * dt
        ship.position.y += shipVel.y * dt
        if (ship.position.x < -3.4) { ship.position.x = -3.4; shipVel.x = Math.max(0, shipVel.x) }
        if (ship.position.x > 3.4) { ship.position.x = 3.4; shipVel.x = Math.min(0, shipVel.x) }
        if (ship.position.y < 0.1) { ship.position.y = 0.1; shipVel.y = Math.max(0, shipVel.y) }
        if (ship.position.y > 3.9) { ship.position.y = 3.9; shipVel.y = Math.min(0, shipVel.y) }
        if (!combat) ship.position.y = 1.5 + Math.sin(t * 1.2) * 0.05
        const vx = shipVel.x
        const vy = shipVel.y
        const bankTarget = THREE.MathUtils.clamp(-vx * 0.10, -0.6, 0.6)
        ship.rotation.z += (bankTarget - ship.rotation.z) * (1 - Math.exp(-dt * 5))
        ship.rotation.x = -Math.PI / 2.25 + THREE.MathUtils.clamp(vy * 0.04, -0.25, 0.25)
        // RCS puffs: the burn shows on the side opposite the thrust.
        puffCooldown -= dt
        if (puffCooldown <= 0) {
          if (thrustX > 0.25) { firePuffs(-1, 0); puffCooldown = 0.09 }
          else if (thrustX < -0.25) { firePuffs(1, 0); puffCooldown = 0.09 }
          if (thrustY > 0.25) { firePuffs(0, -1); puffCooldown = 0.09 }
          else if (thrustY < -0.25) { firePuffs(0, 1); puffCooldown = 0.09 }
        }
        puffs.forEach((p) => {
          if (p.life <= 0) return
          p.life -= dt
          const k = Math.max(0, p.life / 0.26)
          p.mesh.position.addScaledVector(p.dir, dt * 1.4)
          p.mesh.scale.set(1 + (1 - k) * 1.6, 1 + (1 - k) * 2.2, 1 + (1 - k) * 1.6)
          ;(p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.5 * k
          if (p.life <= 0) p.mesh.visible = false
        })
        // Firing.
        fireCooldown -= dt
        if (combat && (pointerHeld || (sR.active && Math.hypot(sR.x, sR.y) > 0.35)) && fireCooldown <= 0) {
          fireLasers(t)
          fireCooldown = 0.13
        }
        beams.forEach((beam) => {
          if (beam.life > 0) {
            beam.life -= dt
            beam.mesh.position.x = ship.position.x + beam.side
            beam.mesh.position.y = ship.position.y - 0.1
            if (beam.life <= 0) beam.mesh.visible = false
          }
        })

        // Stars stream past.
        const pos = starGeo.attributes.position as THREE.BufferAttribute
        const arr = pos.array as Float32Array
        for (let i = 0; i < starCount; i++) {
          arr[i * 3 + 2] += spd * dt * 0.9
          if (arr[i * 3 + 2] > 14) arr[i * 3 + 2] -= 460
        }
        pos.needsUpdate = true

        // Destination planet.
        const radius = 2 + 16 * Math.pow(closeness, 2.2)
        planet.scale.setScalar(radius)
        planet.position.set(6.5 - closeness * 2.2, 3.4, -80 + closeness * 30)
        planet.rotation.y = t * 0.02
        if (planet.userData.planet !== s.currentPlanet) {
          planet.userData.planet = s.currentPlanet
          planet.material = planetMats[s.currentPlanet]
          glowMat.uniforms.c.value.setHex(PLANET_COLORS[s.currentPlanet])
        }

        // Ring trails: a fresh trail every few seconds, Sonic-style.
        if (combat) {
          ringTimer -= dt
          if (ringTimer <= 0) {
            spawnRingTrail()
            ringTimer = 4.5 + Math.random() * 2
          }
        }
        rings.forEach((ring) => {
          if (!ring.active) return
          ring.prevZ = ring.mesh.position.z
          ring.mesh.position.z += spd * dt
          ring.mesh.rotation.z = Math.sin(t * 0.8) * 0.08
          const z = ring.mesh.position.z
          if (combat && ring.prevZ < 0 && z >= 0 && !ring.scored) {
            ring.scored = true
            const dx = ring.mesh.position.x - ship.position.x
            const dy = ring.mesh.position.y - ship.position.y
            if (Math.hypot(dx, dy) < 1.75) {
              s.addRing()
              gameAudio.coin()
              s.addHoldValue(250)
              s.repairShield(4)
              // Slipstream: threading a ring closes the distance faster.
              s.setDistances({ ...s.distances, [s.currentPlanet]: Math.max(0, s.distances[s.currentPlanet] - 90) })
              bursts.spawn(ring.mesh.position, goldColor, 18, 3.5)
              ;(ring.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x1d5f66)
            }
          }
          if (z > 13) {
            ring.active = false
            ring.mesh.visible = false
          }
        })

        // Hunter drones are off the course — flight is about threading
        // rings, not survival. The pool stays unused for now.
        drones.forEach((drone) => {
          if (!drone.active) return
          const p = drone.group.position
          p.z += spd * dt * 0.86
          p.x += (ship.position.x - p.x) * dt * 0.22
          p.y += (ship.position.y - p.y) * dt * 0.22 + Math.sin(t * 2.2 + drone.phase) * dt * 0.5
          drone.group.rotation.y = Math.PI + Math.sin(t * 1.7 + drone.phase) * 0.3
          if (p.z > 12) {
            drone.active = false
            drone.group.visible = false
            return
          }
          if (combat && p.z > -1.6 && p.z < 1.6) {
            const dx = p.x - ship.position.x
            const dy = p.y - ship.position.y
            if (dx * dx + dy * dy < 1.35) {
              bursts.spawn(p, hitColor, 22, 5)
              drone.active = false
              drone.group.visible = false
              damageShip(10, t)
            }
          }
        })

        bursts.tick(dt)

        // Camera: loose follow + impact shake + damage flash decay.
        shake = Math.max(0, shake - dt * 1.5)
        const shX = (Math.random() - 0.5) * shake * 0.35
        const shY = (Math.random() - 0.5) * shake * 0.35
        camera.position.set(ship.position.x * 0.24 + shX, 2.1 + ship.position.y * 0.1 + shY, 7.6)
        camera.lookAt(ship.position.x * 0.45, 1.55, -12)
        flashLevel = Math.max(0, flashLevel - dt * 1.1)
        ;(flash.material as THREE.MeshBasicMaterial).opacity = flashLevel
        // Invulnerability blink.
        ship.visible = !(t < invulnerableUntil && Math.floor(t * 14) % 2 === 0)
      }
    }

    const clock = new THREE.Clock()
    let animation = 0
    const loop = () => {
      const dt = Math.min(clock.getDelta(), 0.05)
      tickScene(clock.elapsedTime, dt)
      composer.render()
      animation = window.requestAnimationFrame(loop)
    }
    animation = window.requestAnimationFrame(loop)

    return () => {
      window.cancelAnimationFrame(animation)
      window.removeEventListener('resize', resize)
      cleanupFns.forEach((fn) => fn())
      disposeScene(scene)
      envTexture.dispose()
      pmrem.dispose()
      composer.dispose()
      renderer.dispose()
    }
  }, [mode])

  return (
    <canvas
      aria-label={mode === 'SURFACE' ? 'Alien planet surface' : 'Spaceflight view'}
      className="game-canvas"
      ref={canvasRef}
      style={{ touchAction: 'none' }}
    />
  )
}
