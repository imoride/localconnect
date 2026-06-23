import { sendMessageOrThrow as sendWhatsApp, sendOtpTemplate } from '../bot/whatsapp.js'
import { supabase } from '../db/supabase.js'

// Simple in-memory OTP store — replace with Redis in production
const otpStore = new Map()
// Rate-limit state per phone number
const rateState = new Map()
// Phones that have passed OTP verification (phone -> expiry ms). Registration
// requires an entry here, so a vendor cannot register an unverified number.
const verifiedPhones = new Map()
const VERIFIED_TTL_MS = 30 * 60 * 1000 // 30 minutes to finish the form after verifying

// Called by the registration route to enforce "OTP first".
export function isPhoneVerified(formatted) {
  const exp = verifiedPhones.get(formatted)
  if (!exp) return false
  if (Date.now() > exp) { verifiedPhones.delete(formatted); return false }
  return true
}

export function clearVerifiedPhone(formatted) {
  verifiedPhones.delete(formatted)
}

const SEND_COOLDOWN_MS = 60 * 1000          // 1 message per minute per number
const MAX_SENDS_PER_WINDOW = 5               // and at most 5 per...
const RATE_WINDOW_MS = 60 * 60 * 1000        // ...rolling hour

// Accept only valid Nigerian mobile numbers (234 + 10 digits, or 0 + 10 digits)
export function normalizeNgPhone(raw) {
  const cleaned = String(raw || '').replace(/\D/g, '')
  let formatted
  if (cleaned.startsWith('234') && cleaned.length === 13) formatted = cleaned
  else if (cleaned.startsWith('0') && cleaned.length === 11) formatted = `234${cleaned.slice(1)}`
  else if (cleaned.length === 10) formatted = `234${cleaned}`
  else return null
  // Nigerian mobile prefixes start 70/80/81/90/91 after the country code
  if (!/^234(70|701|702|703|704|705|706|707|708|709|80|81|90|91|7|8|9)/.test(formatted)) {
    // loose check — must at least be 234 followed by 7/8/9
    if (!/^234[789]/.test(formatted)) return null
  }
  return formatted
}

export default async function authRoutes(fastify) {
  // Send OTP to vendor's phone via Termii
  fastify.post('/send-otp', async (req, reply) => {
    const { phone } = req.body
    if (!phone) return reply.code(400).send({ error: 'Phone number required' })

    const formatted = normalizeNgPhone(phone)
    if (!formatted) return reply.code(400).send({ error: 'Enter a valid Nigerian phone number' })

    // Rate limiting — block bursts and SMS-bombing of arbitrary numbers
    const now = Date.now()
    const state = rateState.get(formatted) || { last: 0, count: 0, windowStart: now }
    if (now - state.windowStart > RATE_WINDOW_MS) { state.count = 0; state.windowStart = now }
    if (now - state.last < SEND_COOLDOWN_MS) {
      return reply.code(429).send({ error: 'Please wait a minute before requesting another code.' })
    }
    if (state.count >= MAX_SENDS_PER_WINDOW) {
      return reply.code(429).send({ error: 'Too many code requests. Try again later.' })
    }
    state.last = now
    state.count += 1
    rateState.set(formatted, state)

    const otp = Math.floor(100000 + Math.random() * 900000).toString()
    const expiresAt = Date.now() + 10 * 60 * 1000 // 10 minutes

    otpStore.set(formatted, { otp, expiresAt, attempts: 0 })

    // Deliver the code over WhatsApp. A template is REQUIRED to message someone
    // who has not chatted us in the last 24h (plain text would be silently
    // dropped by Meta). We try the approved template first, then fall back to
    // plain text for users who already have an open conversation window.
    const plainText = `Your *LocalConnect* verification code is: *${otp}*\n\nIt expires in 10 minutes. Do not share this code with anyone.`
    let templateErr = null

    if (process.env.WHATSAPP_OTP_TEMPLATE) {
      try {
        await sendOtpTemplate(formatted, otp)
        return { success: true, message: 'OTP sent to your WhatsApp' }
      } catch (err) {
        templateErr = err.response?.data || err.message
        fastify.log.warn({ whatsapp: templateErr }, 'OTP template send failed, trying plain text')
      }
    }

    try {
      await sendWhatsApp(formatted, plainText)
      return { success: true, message: 'OTP sent to your WhatsApp' }
    } catch (err) {
      const detail = err.response?.data || err.message
      fastify.log.error({ whatsapp: detail, templateErr }, 'WhatsApp send-otp failed')
      return reply.code(500).send({
        error: 'We could not send the code to your WhatsApp. If you have never chatted our bot, send "hi" to our WhatsApp number first, then tap Resend.',
        detail: typeof detail === 'string' ? detail : JSON.stringify(detail)
      })
    }
  })

  // Verify OTP
  fastify.post('/verify-otp', async (req, reply) => {
    const { phone, otp } = req.body
    const formatted = normalizeNgPhone(phone)
    if (!formatted || !otp) return reply.code(400).send({ error: 'Phone and code required' })

    const record = otpStore.get(formatted)
    if (!record) return reply.code(400).send({ error: 'OTP not found. Please request a new one.' })
    if (Date.now() > record.expiresAt) {
      otpStore.delete(formatted)
      return reply.code(400).send({ error: 'OTP expired. Please request a new one.' })
    }
    // Brute-force guard — lock after 5 wrong attempts
    if (record.attempts >= 5) {
      otpStore.delete(formatted)
      return reply.code(429).send({ error: 'Too many attempts. Please request a new code.' })
    }
    if (record.otp !== otp.toString()) {
      record.attempts += 1
      otpStore.set(formatted, record)
      return reply.code(400).send({ error: 'Invalid OTP' })
    }

    otpStore.delete(formatted)
    verifiedPhones.set(formatted, Date.now() + VERIFIED_TTL_MS)
    return { success: true, verified: true }
  })
}
