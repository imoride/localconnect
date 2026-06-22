import axios from 'axios'

// Simple per-IP rate limiter: max 10 AI requests per 10 minutes per IP
const aiRateMap = new Map()
const AI_LIMIT = 10
const AI_WINDOW_MS = 10 * 60 * 1000

function checkAiRate(ip) {
  const now = Date.now()
  const state = aiRateMap.get(ip) || { count: 0, start: now }
  if (now - state.start > AI_WINDOW_MS) { state.count = 0; state.start = now }
  state.count += 1
  aiRateMap.set(ip, state)
  return state.count <= AI_LIMIT
}

// AI-assisted invoice/receipt note. Works without a key (returns a sensible
// fallback); if ANTHROPIC_API_KEY is set, Claude writes a warmer, tailored note.
export default async function invoiceRoutes(fastify) {
  fastify.post('/ai-note', async (req, reply) => {
    if (!checkAiRate(req.ip)) {
      return reply.code(429).send({ error: 'Too many requests. Please wait a moment.' })
    }
    const { business, customer, type, items } = req.body || {}
    const fallback = `Thank you${customer ? ' ' + customer : ''} for your patronage. We appreciate your business and look forward to serving you again.`

    const key = process.env.ANTHROPIC_API_KEY
    if (!key) return { note: fallback }

    try {
      const summary = (items || []).map(i => `${i.qty} x ${i.desc} @ ₦${i.price}`).join('; ')
      const { data } = await axios.post('https://api.anthropic.com/v1/messages', {
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 150,
        messages: [{
          role: 'user',
          content: `Write a short, warm, professional ${type === 'RECEIPT' ? 'payment receipt' : 'invoice'} note (max 2 sentences, under 40 words, no greeting line, no signature) for a Nigerian small business "${business || 'our business'}" to customer "${customer || 'the customer'}". Services: ${summary || 'general services'}. Return only the note text.`
        }]
      }, {
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        timeout: 15000
      })
      const note = data?.content?.[0]?.text?.trim()
      return { note: note || fallback }
    } catch (err) {
      fastify.log.error(err.response?.data || err.message)
      return { note: fallback }
    }
  })
}
