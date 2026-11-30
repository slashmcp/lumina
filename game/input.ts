// Shared, per-frame flight input that lives outside React state:
// the HUD (virtual sticks, tilt toggle) writes it, the canvas reads it
// every frame. Keeping it out of the store avoids re-render churn.
export const flightInput = {
  tiltOn: false,
  // Virtual sticks. x: -1 (left) .. 1 (right); y: -1 (down) .. 1 (up).
  stickL: { active: false, x: 0, y: 0 },
  stickR: { active: false, x: 0, y: 0 },
}

// Live surface positions, written by the canvas each frame so the
// HUD can judge distances (e.g. whether Sorn can hear the pilot).
export const surfaceState = {
  pilotX: 0,
  pilotZ: 0,
  sornX: -4.4,
  sornZ: -11,
}
