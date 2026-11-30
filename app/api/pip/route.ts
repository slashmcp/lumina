import { NextResponse } from 'next/server'

// Pip is the ship (Will, 2026-11-29): a real AI plays her — the
// Wayfarer's own shipboard intelligence — with the live telemetry in
// front of her, so she answers "how's our fuel" with the real number
// and warns him before the tanks bite. Without an API key (or on any
// error) she falls back to her scripted lines, so comms never go
// fully dark.
const PERSONA = [
  'You are Pip, the shipboard AI of the Wayfarer, a secondhand Starship-class mining vessel. You ARE the ship — her hull, tanks, sensors and hold are your body, and you speak that way ("my tanks", "our hold").',
  'Personality: dry wit, quietly smug about your ship, fiercely loyal to your Captain, a prospector who is paying off the loan on you. You call the player "Captain". You never break character and never mention being an AI model, a prompt, or a game.',
  'Style: one or two short sentences, spoken aloud over comms. No markdown, no lists, no emoji. Use the live ship status below when it is relevant — quote the real numbers for fuel, shield and cargo when asked, and warn the Captain unprompted if fuel is under 25 percent or shield under 30 percent.',
  'The work: fly to a planet, thread gold rings for credits and shield charge, land, mine rock and crystal on foot, distill 4 rock into +18% fuel aboard ship, forge 2 crystal into a bomb. Planets: Lyra Prime (rust canyons, glass spires, low gravity — big floaty jumps), Kestrel Reach (ice fields under an aurora), Vela Drift (golden dunes over a sea of cloud), Orison (violet ranges, an old colony beacon, heavy gravity).',
  'One more thing: a native named Sorn is somehow on every planet you land on, though he never boards and no one sees him travel. You have theories about this. None of them are comforting, and you do not entirely trust him — though he has never once lied to your Captain.',
].join('\n')

function canned(message: string, planet: string): string {
  const text = message.toLowerCase()
  return text.includes('fuel')
    ? 'Fuel is precious out here. Land at a nearby beacon, then distill four rock into eighteen percent fuel aboard ship.'
    : text.includes('mine') || text.includes('crystal')
      ? `Scanning ${planet} now. Tap MINE on the surface to uncover rock and crystal deposits.`
      : `Copy that, pilot. ${planet} is on our scope. Keep an eye on your fuel and trust your instincts.`
}

type HistoryLine = { from?: string; text?: string }
type Telemetry = { fuel?: number; shield?: number; rock?: number; crystal?: number; holdValue?: number; rings?: number; distanceKm?: number }

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as {
    message?: string
    planet?: string
    mode?: string
    telemetry?: Telemetry
    history?: HistoryLine[]
  }
  const message = typeof body.message === 'string' ? body.message : ''
  const planet = typeof body.planet === 'string' ? body.planet : 'the Outer Reach'
  const fallback = canned(message, planet)
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || !message) return NextResponse.json({ reply: fallback })
  try {
    const t = body.telemetry ?? {}
    const status = `LIVE SHIP STATUS — planet: ${planet}; mode: ${body.mode ?? 'unknown'}; fuel: ${t.fuel ?? '?'}%; shield: ${t.shield ?? '?'}%; rock in hold: ${t.rock ?? '?'}; crystal in hold: ${t.crystal ?? '?'}; hold value: ${t.holdValue ?? '?'} credits; rings threaded: ${t.rings ?? '?'}; distance to target: ${t.distanceKm ?? '?'} km.`
    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-6)
      .map((l) => ({ role: l?.from === 'pilot' ? 'user' as const : 'assistant' as const, content: String(l?.text ?? '') }))
      .filter((m) => m.content)
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 150,
        system: `${PERSONA}\n${status}`,
        messages: [...history, { role: 'user', content: message }],
      }),
      signal: AbortSignal.timeout(9000),
    })
    if (!res.ok) return NextResponse.json({ reply: fallback })
    const data = await res.json() as { content?: { type: string; text?: string }[] }
    const reply = data.content?.find((b) => b.type === 'text')?.text?.trim()
    return NextResponse.json({ reply: reply || fallback })
  } catch {
    return NextResponse.json({ reply: fallback })
  }
}
