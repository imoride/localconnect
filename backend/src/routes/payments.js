import axios from 'axios'
import crypto from 'crypto'
import { supabase } from '../db/supabase.js'
import { sendVendorContactToBuyer } from '../services/notification.js'

const PAYSTACK_BASE = 'https://api.paystack.co'
// Public base URL for buyer-facing links and Paystack redirects. The live API
// is at localconnect-779p; correct a blank or the old wrong (-api) domain so the
// pay link and post-payment redirects can never point to a dead address.
const LIVE_API = 'https://api.joinlocalconnect.com'
function resolveAppUrl(raw) {
  let u = (raw || '').trim().replace(/\/+$/, '')
  if (!u || u.includes('localconnect-api.onrender.com') || u.includes('localconnect-779p.onrender.com')) u = LIVE_API
  return u
}
const APP_URL = resolveAppUrl(process.env.APP_URL)

// Verify a Paystack reference against their API and fulfill the order exactly once.
async function fulfillPayment(reference, fastify) {
  const { data: paystackRes } = await axios.get(
    `${PAYSTACK_BASE}/transaction/verify/${reference}`,
    { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
  )

  const txn = paystackRes.data
  if (txn.status !== 'success') return { ok: false, reason: 'not_successful' }

  // Idempotency — if we've already marked this paid, stop here
  const { data: existing } = await supabase
    .from('payments')
    .select('paystack_status')
    .eq('paystack_reference', reference)
    .maybeSingle()

  if (existing?.paystack_status === 'success') return { ok: true, already: true }

  const { request_id } = txn.metadata || {}

  await supabase
    .from('payments')
    .update({ paystack_status: 'success', paid_at: new Date().toISOString() })
    .eq('paystack_reference', reference)

  await supabase
    .from('service_requests')
    .update({ connection_fee_paid: true, status: 'accepted' })
    .eq('id', request_id)

  // Open the 1-hour window in which the buyer may switch vendor for free
  await supabase
    .from('jobs')
    .update({ dispute_deadline: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
    .eq('request_id', request_id)

  const { data: request } = await supabase
    .from('service_requests')
    .select('*, buyers(*), vendors:matched_vendor_id(*)')
    .eq('id', request_id)
    .single()

  // If the matched vendor is a driver, mark them BUSY so no other customer can
  // book them mid-trip. They return to ONLINE when they reply DONE.
  if (request?.vendors?.is_driver) {
    await supabase.from('vendors').update({ driver_status: 'busy' }).eq('id', request.vendors.id)
  }

  if (request?.vendors && request?.buyers) {
    await sendVendorContactToBuyer(request.buyers, request.vendors)
  }

  return { ok: true }
}

// Shared initiate logic — used by both the JSON API and the /pay browser page.
async function initiatePayment(request_id, buyer_phone) {
  const { data: request } = await supabase
    .from('service_requests')
    .select('*, buyers(*), vendors:matched_vendor_id(*)')
    .eq('id', request_id)
    .single()

  if (!request) return { error: 'Request not found', code: 404 }
  if (request.connection_fee_paid) return { error: 'already_paid', code: 400 }
  if (request.status !== 'matched') return { error: 'No vendor matched yet', code: 400 }

  const phone = buyer_phone || request.buyers?.phone
  const amount = (process.env.CONNECTION_FEE_NAIRA || 500) * 100 // kobo

  const { data: paystackRes } = await axios.post(
    `${PAYSTACK_BASE}/transaction/initialize`,
    {
      email: `${phone}@localconnect.ng`, // dummy email for Paystack
      amount,
      metadata: {
        request_id,
        buyer_phone: phone,
        custom_fields: [
          { display_name: 'Service', value: request.service_type },
          { display_name: 'Location', value: request.location_address }
        ]
      },
      callback_url: `${APP_URL}/api/payments/verify`
    },
    { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
  )

  await supabase.from('payments').insert({
    request_id,
    buyer_id: request.buyer_id,
    amount,
    paystack_reference: paystackRes.data.reference,
    paystack_status: 'pending'
  })

  return {
    payment_url: paystackRes.data.authorization_url,
    reference: paystackRes.data.reference,
    request
  }
}

// Minimal branded HTML page (used for /pay errors + /success + /error)
function htmlPage({ title, body, color = '#16213e' }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f7fa;color:#1a1a2e;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}
.card{background:#fff;border-radius:16px;padding:40px 28px;max-width:420px;width:100%;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.08)}
.icon{font-size:3.5rem;margin-bottom:12px}
h1{font-size:1.4rem;color:${color};margin-bottom:10px}
p{color:#555;line-height:1.6;font-size:.95rem}
.hint{margin-top:18px;font-size:.85rem;color:#888}
</style></head><body><div class="card">${body}</div></body></html>`
}

export default async function paymentRoutes(fastify) {
  // JSON API — initialize payment (kept for programmatic callers)
  fastify.post('/initiate', async (req, reply) => {
    const { request_id, buyer_phone } = req.body
    try {
      const result = await initiatePayment(request_id, buyer_phone)
      if (result.error) {
        return reply.code(result.code).send({ error: result.error === 'already_paid' ? 'Already paid' : result.error })
      }
      return { payment_url: result.payment_url, reference: result.reference }
    } catch (err) {
      fastify.log.error(err)
      return reply.code(500).send({ error: 'Payment initiation failed' })
    }
  })

  // Browser page — the link the bot sends the buyer. Initializes the payment
  // and redirects straight to Paystack's secure checkout.
  fastify.get('/pay', async (req, reply) => {
    const request_id = req.query.job || req.query.request_id
    const buyer_phone = req.query.phone
    if (!request_id) {
      reply.type('text/html')
      return htmlPage({ title: 'LocalConnect', color: '#e74c3c',
        body: '<div class="icon">⚠️</div><h1>Invalid payment link</h1><p>This link is missing its reference. Please go back to WhatsApp and tap the pay link again.</p>' })
    }
    try {
      const result = await initiatePayment(request_id, buyer_phone)
      if (result.error === 'already_paid') {
        reply.type('text/html')
        return htmlPage({ title: 'Already paid', color: '#16a34a',
          body: '<div class="icon">✅</div><h1>Already paid</h1><p>This connection fee has already been paid. Check your WhatsApp — the vendor\'s contact was sent to you.</p>' })
      }
      if (result.error) {
        reply.type('text/html')
        return htmlPage({ title: 'Payment', color: '#e74c3c',
          body: `<div class="icon">⚠️</div><h1>Can't start payment</h1><p>${result.error}. Please return to WhatsApp and try again.</p>` })
      }
      return reply.redirect(result.payment_url)
    } catch (err) {
      fastify.log.error(err)
      reply.type('text/html')
      return htmlPage({ title: 'Payment error', color: '#e74c3c',
        body: '<div class="icon">⚠️</div><h1>Something went wrong</h1><p>We could not start your payment. Please return to WhatsApp and tap the link again in a moment.</p>' })
    }
  })

  // Post-payment landing pages (Paystack redirects buyers here via /verify)
  fastify.get('/success', async (req, reply) => {
    reply.type('text/html')
    return htmlPage({ title: 'Payment successful', color: '#16a34a',
      body: '<div class="icon">🎉</div><h1>Payment successful!</h1><p>Your connection fee is confirmed. We have sent the vendor\'s contact details to your WhatsApp.</p><p class="hint">You can close this page and return to WhatsApp.</p>' })
  })

  fastify.get('/error', async (req, reply) => {
    reply.type('text/html')
    return htmlPage({ title: 'Payment failed', color: '#e74c3c',
      body: '<div class="icon">❌</div><h1>Payment not completed</h1><p>Your payment did not go through and you have not been charged. Please return to WhatsApp and tap the pay link to try again.</p>' })
  })

  // Browser callback after payment — verifies, fulfills, then redirects the buyer
  fastify.get('/verify', async (req, reply) => {
    const { reference } = req.query
    if (!reference) return reply.code(400).send({ error: 'No reference' })

    try {
      const result = await fulfillPayment(reference, fastify)
      if (!result.ok) return reply.redirect(`${APP_URL}/api/payments/error`)
      return reply.redirect(`${APP_URL}/api/payments/success?ref=${reference}`)
    } catch (err) {
      fastify.log.error(err)
      return reply.redirect(`${APP_URL}/api/payments/error`)
    }
  })

  // Paystack server-to-server webhook — the authoritative confirmation.
  // Verified with an HMAC-SHA512 signature over the raw request body.
  fastify.post('/webhook', async (req, reply) => {
    const signature = req.headers['x-paystack-signature']
    const secret = process.env.PAYSTACK_SECRET_KEY

    if (!signature || !secret || !req.rawBody) {
      return reply.code(401).send({ error: 'Unsigned request' })
    }

    const expected = crypto.createHmac('sha512', secret).update(req.rawBody).digest('hex')
    // constant-time compare
    const sigBuf = Buffer.from(signature)
    const expBuf = Buffer.from(expected)
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      fastify.log.warn('Paystack webhook signature mismatch')
      return reply.code(401).send({ error: 'Invalid signature' })
    }

    const event = req.body
    if (event?.event === 'charge.success') {
      try {
        await fulfillPayment(event.data.reference, fastify)
      } catch (err) {
        fastify.log.error(err)
        // Still 200 so Paystack does not hammer retries; we logged it
      }
    }

    return reply.code(200).send({ received: true })
  })
}
