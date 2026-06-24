import axios from 'axios'
import { supabase } from '../db/supabase.js'

// Map a free-typed service request to the closest real service we offer.
// Strategy: a direct keyword hit first (instant), then AI if available, then a
// token-overlap fallback. Returns { id, title } or null when nothing fits.
export async function mapServiceText(text, catalog) {
  const services = []
  for (const list of Object.values(catalog.byCat)) for (const s of list) services.push(s)

  const t = String(text || '').toLowerCase().trim()
  if (!t) return null

  // 1) Direct match (title equals / contains / is contained)
  let direct = services.find(s => {
    const title = s.title.toLowerCase()
    return title === t || title.includes(t) || t.includes(title)
  })
  if (direct) return direct

  // Pre-compute a token-overlap best guess for later fallback. Drop generic
  // words ("home", "my", "fix"...) so we don't false-match on them.
  const STOP = new Set(['home','house','my','for','the','come','comes','coming','that','this',
    'need','want','please','near','get','someone','person','good','best','around','can','will',
    'and','with','your','our','a','an','of','to','in','at','me','you'])
  const tokenize = str => str.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !STOP.has(w))
  const toks = new Set(tokenize(t))
  let best = null, bestScore = 0
  for (const s of services) {
    let score = 0
    for (const st of tokenize(s.title)) if (toks.has(st)) score++
    if (score > bestScore) { bestScore = score; best = s }
  }

  // 2) AI mapping (preferred when configured) — translates phrasing/slang
  const key = process.env.ANTHROPIC_API_KEY
  if (key) {
    try {
      const listStr = services.map(s => `${s.id}: ${s.title}`).join('\n')
      const { data } = await axios.post('https://api.anthropic.com/v1/messages', {
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 20,
        messages: [{
          role: 'user',
          content: `A Nigerian user is looking for this service: "${text}". From the list below, reply with ONLY the single id that best matches what they need, or the word NONE if nothing reasonably fits.\n\n${listStr}`
        }]
      }, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, timeout: 12000 })
      const ans = (data?.content?.[0]?.text || '').trim()
      if (/^none$/i.test(ans)) return null
      const found = services.find(s => s.id === ans)
      if (found) return found
    } catch { /* fall through to keyword fallback */ }
  }

  // 3) Token-overlap fallback
  return bestScore >= 1 ? best : null
}

// Save an unmet (or unfulfilled) request so the admin can see what to recruit.
export async function recordDemand({ phone, rawText, serviceKey = null, matched = false, state = null, lga = null, area = null, latitude = null, longitude = null }) {
  try {
    await supabase.from('service_demand').insert({
      buyer_phone: phone,
      raw_text: rawText,
      service_key: serviceKey,
      matched,
      state, lga, area, latitude, longitude
    })
  } catch (err) {
    console.error('recordDemand failed:', err.message)
  }
}
