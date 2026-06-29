import { supabase } from '../db/supabase.js'

// Light per-IP rate limiting so the 5-character verify codes can't be
// brute-forced to harvest receipt details. Memory-only is fine: a reset just
// gives an attacker a few more attempts, which the limit still bounds.
const verifyHits = new Map() // ip -> { count, windowStart }
const VERIFY_WINDOW_MS = 60 * 1000
const VERIFY_MAX = 12 // 12 checks per minute per IP is plenty for honest use
function verifyRateLimited(ip) {
  const now = Date.now()
  const s = verifyHits.get(ip) || { count: 0, windowStart: now }
  if (now - s.windowStart > VERIFY_WINDOW_MS) { s.count = 0; s.windowStart = now }
  s.count += 1
  verifyHits.set(ip, s)
  return s.count > VERIFY_MAX
}

// Public receipt verification. Anyone can confirm a LocalConnect receipt is
// genuine by its code (e.g. LC-RC-00042-7K9X3). A forged receipt won't match.
export default async function receiptRoutes(fastify) {
  fastify.get('/verify', async (req, reply) => {
    if (verifyRateLimited(req.ip)) {
      return reply.code(429).send({ valid: false, error: 'Too many checks. Please wait a minute and try again.' })
    }
    const code = String(req.query.code || '').trim().toUpperCase()
    if (!code) return { valid: false, error: 'No code provided' }

    // The code is the receipt number plus a "-<verify code>" suffix.
    const idx = code.lastIndexOf('-')
    const receiptNo = idx > 0 ? code.slice(0, idx) : code
    const verifyCode = idx > 0 ? code.slice(idx + 1) : ''

    const { data } = await supabase
      .from('receipts')
      .select('receipt_no, verify_code, vendor_name, customer_name, doc_type, total, created_at')
      .eq('receipt_no', receiptNo)
      .maybeSingle()

    if (!data) return { valid: false }
    // If the record has a verify code, it must match exactly.
    if (data.verify_code && data.verify_code.toUpperCase() !== verifyCode) return { valid: false }

    // Note: vendor/customer phone numbers are deliberately NOT returned here —
    // this is a public endpoint and should only confirm authenticity, not leak PII.
    return {
      valid: true,
      receipt_no: data.receipt_no,
      vendor: data.vendor_name,
      customer: data.customer_name,
      type: data.doc_type,
      total: Number(data.total || 0),
      date: data.created_at
    }
  })
}
