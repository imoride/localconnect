import axios from 'axios'
import crypto from 'crypto'
import { supabase } from '../db/supabase.js'
import { sendVendorContactToBuyer } from '../services/notification.js'

const PAYSTACK_BASE = 'https://api.paystack.co'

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

  // Open the 15-minute window in which the buyer may switch vendor for free
  await supabase
    .from('jobs')
    .update({ dispute_deadline: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
    .eq('request_id', request_id)

  const { data: request } = await supabase
    .from('service_requests')
    .select('*, buyers(*), vendors:matched_vendor_id(*)')
    .eq('id', request_id)
    .single()

  if (request?.vendors && request?.buyers) {
    await sendVendorContactToBuyer(request.buyers, request.vendors)
  }

  return { ok: true }
}

export default async function paymentRoutes(fastify) {
  // Initialize payment — buyer clicks pay to unlock vendor contact
  fastify.post('/initiate', async (req, reply) => {
    const { request_id, buyer_phone } = req.body

    const { data: request } = await supabase
      .from('service_requests')
      .select('*, buyers(*), vendors:matched_vendor_id(*)')
      .eq('id', request_id)
      .single()

    if (!request) return reply.code(404).send({ error: 'Request not found' })
    if (request.connection_fee_paid) return reply.code(400).send({ error: 'Already paid' })
    if (request.status !== 'matched') return reply.code(400).send({ error: 'No vendor matched yet' })

    const amount = (process.env.CONNECTION_FEE_NAIRA || 500) * 100 // convert to kobo

    try {
      const { data: paystackRes } = await axios.post(
        `${PAYSTACK_BASE}/transaction/initialize`,
        {
          email: `${buyer_phone}@localconnect.ng`, // dummy email for Paystack
          amount,
          metadata: {
            request_id,
            buyer_phone,
            custom_fields: [
              { display_name: 'Service', value: request.service_type },
              { display_name: 'Location', value: request.location_address }
            ]
          },
          callback_url: `${process.env.APP_URL}/api/payments/verify`
        },
        { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
      )

      // Store payment record
      await supabase.from('payments').insert({
        request_id,
        buyer_id: request.buyer_id,
        amount,
        paystack_reference: paystackRes.data.reference,
        paystack_status: 'pending'
      })

      return {
        payment_url: paystackRes.data.authorization_url,
        reference: paystackRes.data.reference
      }
    } catch (err) {
      fastify.log.error(err)
      return reply.code(500).send({ error: 'Payment initiation failed' })
    }
  })

  // Browser callback after payment — verifies, fulfills, then redirects the buyer
  fastify.get('/verify', async (req, reply) => {
    const { reference } = req.query
    if (!reference) return reply.code(400).send({ error: 'No reference' })

    try {
      const result = await fulfillPayment(reference, fastify)
      if (!result.ok) return reply.redirect(`${process.env.APP_URL}/error`)
      return reply.redirect(`${process.env.APP_URL}/success?ref=${reference}`)
    } catch (err) {
      fastify.log.error(err)
      return reply.redirect(`${process.env.APP_URL}/error`)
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
