import { NextResponse } from 'next/server'

// Pip's live voice (Will, 2026-11-29): ElevenLabs Sarah speaks the
// AI's replies as they're written — the pre-rendered clips only
// cover her scripted lines. Needs ELEVENLABS_API_KEY in the project
// env; without it the route answers 503 and the client falls back
// to the device voice, so comms never break.
const SARAH = 'EXAVITQu4vr4xnSDxMaL'

// Sorn's voice (Will, 2026-11-30): George read as British, and a
// four-eyed alien should not sound like a BBC narrator — Adam is
// the deep American voice, run loose and boosted below for a
// monster-ish growl. (Clyde's ID 502'd on this account — not in
// its library.) ELEVENLABS_SORN_VOICE_ID still overrides.
const SORN = 'pNInz6obpgDQGcFmaJgB'

export async function POST(request: Request) {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) return new NextResponse(null, { status: 503 })
  const body = await request.json().catch(() => ({})) as { text?: string; voice?: string }
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 300) : ''
  if (!text) return new NextResponse(null, { status: 400 })
  try {
    const isSorn = body.voice === 'sorn'
    const voiceId = isSorn
      ? (process.env.ELEVENLABS_SORN_VOICE_ID || SORN)
      : (process.env.ELEVENLABS_VOICE_ID || SARAH)
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_flash_v2_5',
        // Sorn runs loose and boosted — lower stability and some
        // style so the growl has rough edges. Pip stays clean.
        voice_settings: isSorn
          ? { stability: 0.32, similarity_boost: 0.8, style: 0.55, use_speaker_boost: true }
          : { stability: 0.5, similarity_boost: 0.75 },
      }),
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return new NextResponse(null, { status: 502 })
    const audio = await res.arrayBuffer()
    return new NextResponse(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } })
  } catch {
    return new NextResponse(null, { status: 502 })
  }
}
