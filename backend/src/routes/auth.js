import axios from 'axios'
import { supabase } from '../db/supabase.js'

// Simple in-memory OTP store — replace with Redis in production
const otpStore = new Map()

export default async function authRoutes(fastify) {
  // Send OTP to vendor's phone via Termii
  fastify.post('/send-otp', async (req, reply) => {
    const { phone } = req.body
    if (!phone) return reply.code(400).send({ error: 'Phone number required' })

    const cleaned = phone.replace(/\D/g, '')
    const formatted = cleaned.startsWith('0') ? `234${cleaned.slice(1)}` : cleaned

    const otp = Math.floor(100000 + Math.random() * 900000).toString()
    const expiresAt = Date.now() + 10 * 60 * 1000 // 10 minutes

    otpStore.set(formatted, { otp, expiresAt })

    try {
      await axios.post('https://api.ng.termii.com/api/sms/send', {
        to: formatted,
        from: process.env.TERMII_SENDER_ID,
        sms: `Your LocalConnect verification code is: ${otp}. Valid for 10 minutes. Do not share this code.`,
        type: 'plain',
        api_key: process.env.TERMII_API_KEY,
        channel: 'generic'
      })
      return { success: true, message: 'OTP sent' }
    } catch (err) {
      fastify.log.error(err)
      return reply.code(500).send({ error: 'Failed to send OTP' })
    }
  })

  // Verify OTP
  fastify.post('/verify-otp', async (req, reply) => {
    const { phone, otp } = req.body
    const cleaned = phone.replace(/\D/g, '')
    const formatted = cleaned.startsWith('0') ? `234${cleaned.slice(1)}` : cleaned

    const record = otpStore.get(formatted)
    if (!record) return reply.code(400).send({ error: 'OTP not found. Please request a new one.' })
    if (Date.now() > record.expiresAt) {
      otpStore.delete(formatted)
      return reply.code(400).send({ error: 'OTP expired. Please request a new one.' })
    }
    if (record.otp !== otp.toString()) {
      return reply.code(400).send({ error: 'Invalid OTP' })
    }

    otpStore.delete(formatted)
    return { success: true, verified: true }
  })
}
