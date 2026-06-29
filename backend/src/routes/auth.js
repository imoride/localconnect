import crypto from 'crypto'
import { sendMessageOrThrow as sendWhatsApp, sendOtpTemplate } from '../bot/whatsapp.js'
import { supabase } from '../db/supabase.js'

// OTP codes and "verified" status live in the phone_verifications table so a
// server restart never loses a vendor who is partway through registration.
const VERIFIED_TTL_MS = 30 * 60 * 1000 // 30 minutes to finish the form after verifying
const OTP_TTL_MS = 10 * 60 * 1000

// Rate-limit state stays in memory — if it resets on restart the only effect is
// a user could request one more code, which is harmless.
const rateState = new Map()
const SEND_COOLDOWN_MS = 60 * 1000          // 1 message per minute per number
const MAX_SENDS_PER_WINDOW = 5               // and at most 5 per...
const RATE_WINDOW_MS = 60 * 60 * 1000        // ...rolling hour

// Called by the registration route to enforce "OTP first".
export async function isPhoneVerified(formatted) {
  const { data } = await supabase
    .from('phone_verifications')
    .select('verified_until')
    .eq('phone', formatted)
    .maybeSingle()
  if (!data?.verified_until) return false
  return new Date(data.verified_until).getTime() > Date.now()
}

export async function clearVerifiedPhone(formatted) {
  await supabase.from('phone_verifications')
    .update({ verified_until: null }).eq('phone', formatted)
}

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
  // Send OTP to the vendor's WhatsApp
  fastify.post('/send-otp', async (req, reply) => {
    const { phone } = req.body
    if (!phone) return reply.code(400).send({ error: 'Phone number required' })

    const formatted = normalizeNgPhone(phone)
    if (!formatted) return reply.code(400).send({ error: 'Enter a valid Nigerian phone number' })

    // Rate limiting — block bursts and bombing of arbitrary numbers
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

    const otp = crypto.randomInt(100000, 1000000).toString()
    const otpExpiresAt = new Date(now + OTP_TTL_MS).toISOString()

    // Persist the code (keep any existing verified_until untouched)
    await supabase.from('phone_verifications').upsert({
      phone: formatted, otp, otp_expires_at: otpExpiresAt, attempts: 0, updated_at: new Date().toISOString()
    }, { onConflict: 'phone' })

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

    const { data: record } = await supabase
      .from('phone_verifications')
      .select('otp, otp_expires_at, attempts')
      .eq('phone', formatted)
      .maybeSingle()

    if (!record?.otp) return reply.code(400).send({ error: 'OTP not found. Please request a new one.' })
    if (new Date(record.otp_expires_at).getTime() < Date.now()) {
      await supabase.from('phone_verifications').update({ otp: null }).eq('phone', formatted)
      return reply.code(400).send({ error: 'OTP expired. Please request a new one.' })
    }
    // Brute-force guard — lock after 5 wrong attempts
    if ((record.attempts || 0) >= 5) {
      await supabase.from('phone_verifications').update({ otp: null }).eq('phone', formatted)
      return reply.code(429).send({ error: 'Too many attempts. Please request a new code.' })
    }
    if (record.otp !== otp.toString()) {
      await supabase.from('phone_verifications')
        .update({ attempts: (record.attempts || 0) + 1 }).eq('phone', formatted)
      return reply.code(400).send({ error: 'Invalid OTP' })
    }

    // Success — clear the code and open the verified window
    await supabase.from('phone_verifications').update({
      otp: null,
      verified_until: new Date(Date.now() + VERIFIED_TTL_MS).toISOString()
    }).eq('phone', formatted)
    return { success: true, verified: true }
  })
}
