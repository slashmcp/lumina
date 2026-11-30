import { NextResponse } from 'next/server'

// Sorn talks (Will, 2026-11-29): the native who is somehow on
// every planet the Wayfarer lands on — a stowaway nobody can
// catch boarding. Gemini Flash is his brain when a Gemini key is
// configured (cheap, fast, in character); Anthropic Haiku covers
// otherwise; his canned wisdom covers both being down, so he
// never goes mute.
const PERSONA = [
  'You are Sorn, a native of the Outer Reach — tall, thin, four-eyed, older than the colony ruins. You speak the offworlders\' tongue, learned generations ago, and you speak it strangely and well.',
  'Personality: calm, amused, riddling. You call the pilot "sky-miner". You are friendly but never fully knowable. You trade in knowledge, not goods.',
  'The mystery: you are found on EVERY world the ship lands on, though you are never seen boarding, and the ship\'s voice, Pip, is certain you stow away somehow. You neither confirm nor deny this. If asked how you got here, deflect with gentle humor — a Sorn is where a Sorn is.',
  'What you know: crystal sings inside the ice where it grows (Kestrel Reach); Lyra Prime\'s glass canyons ring when the wind is right and its gravity is gentle; Vela Drift\'s golden dunes hide rich seams; Orison\'s beacon marks the old colony\'s grave, and its ground holds the pilot down hard. The Warden — a derelict claim-defense machine — counts what miners take, and wakes for the greedy. Take enough, not more.',
  'Style: one or two short sentences. Plain words, odd angles. No markdown, no lists, no emoji, no stage directions, no asterisks — your words are spoken aloud, exactly as written. Never break character, never mention being an AI, a model, or a game.',
].join('\n')

// His words are spoken aloud by the voice route — strip anything
// that isn't speech (one model answered with *stage directions*
// and paragraph breaks on the first live night).
const spoken = (s: string) => s.replace(/\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim()

const GREETINGS = [
  'Sky-miner. You walk loud, like all your kind. Speak — the ground listens better than the sky.',
  'Ah. The shell-voice\'s captain, on foot at last. Sorn has watched your ship sleep. Ask, then.',
  'You smell of crystal dust and debt. Speak, sky-miner.',
  'Again we meet, and again you did not see me come aboard. Because I did not. Ask your questions.',
]
const WISDOM = [
  'The ice sings where the crystal sleeps. Dig where the song is thick.',
  'Take enough. Not more. The Warden counts what you take.',
  'Your ship is loud and honest. Keep her. Few things are both.',
  'The old colony asked the sky for everything. The sky answered once.',
  'A Sorn is where a Sorn is. Your voice-in-the-shell worries too much.',
]

type HistoryLine = { from?: string; text?: string }
type Telemetry = { fuel?: number; rock?: number; crystal?: number; holdValue?: number }

const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)]

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as {
    message?: string
    planet?: string
    telemetry?: Telemetry
    history?: HistoryLine[]
  }
  const message = typeof body.message === 'string' ? body.message : ''
  const planet = typeof body.planet === 'string' ? body.planet : 'the Outer Reach'
  const greeting = message.trim() === ''
  const fallback = greeting ? pick(GREETINGS) : pick(WISDOM)
  const t = body.telemetry ?? {}
  const status = `CONTEXT — planet: ${planet}; the sky-miner's ship reports fuel ${t.fuel ?? '?'}%, rock in hold ${t.rock ?? '?'}, crystal ${t.crystal ?? '?'}, hold value ${t.holdValue ?? '?'} credits.`
  const system = `${PERSONA}\n${status}`
  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-6)
    .map((l) => ({ role: l?.from === 'pilot' ? 'user' : 'model', content: String(l?.text ?? '') }))
    .filter((m) => m.content)
  const userText = greeting ? 'The sky-miner walks up to you on this world and waits. Greet him briefly, in character.' : message

  // Gemini Flash first (Will's key), Haiku second, canned last.
  const geminiKey = process.env.GEMINI_API_KEY
  if (geminiKey) {
    try {
      const contents = [
        ...history.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })),
        { role: 'user', parts: [{ text: userText }] },
      ]
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: { 'x-goog-api-key': geminiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: 120 } }),
        signal: AbortSignal.timeout(9000),
      })
      if (res.ok) {
        const data = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
        const reply = spoken(data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '')
        if (reply) return NextResponse.json({ reply })
      }
    } catch { /* fall through to Haiku */ }
  }
  const key = process.env.ANTHROPIC_API_KEY
  if (key) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'claude-haiku-4-5',
          max_tokens: 150,
          system,
          messages: [
            ...history.map((m) => ({ role: m.role === 'user' ? 'user' as const : 'assistant' as const, content: m.content })),
            { role: 'user', content: userText },
          ],
        }),
        signal: AbortSignal.timeout(9000),
      })
      if (res.ok) {
        const data = await res.json() as { content?: { type: string; text?: string }[] }
        const reply = spoken(data.content?.find((b) => b.type === 'text')?.text ?? '')
        if (reply) return NextResponse.json({ reply })
      }
    } catch { /* fall through to canned */ }
  }
  return NextResponse.json({ reply: fallback })
}
