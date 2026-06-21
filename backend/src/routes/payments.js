import axios from 'axios'
import { supabase } from '../db/supabase.js'
import { sendVendorContactToBuyer } from '../services/notification.js'

const PAYSTACK_BASE = 'https://api.paystack.co'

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

  // Paystack webhook / callback — called after successful payment
  fastify.get('/verify', async (req, reply) => {
    const { reference } = req.query
    if (!reference) return reply.code(400).send({ error: 'No reference' })

    try {
      const { data: paystackRes } = await axios.get(
        `${PAYSTACK_BASE}/transaction/verify/${reference}`,
        { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
      )

      const txn = paystackRes.data

      if (txn.status !== 'success') {
        return reply.code(400).send({ error: 'Payment not successful' })
      }

      const { request_id, buyer_phone } = txn.metadata

      // Update payment record
      await supabase
        .from('payments')
        .update({ paystack_status: 'success', paid_at: new Date().toISOString() })
        .eq('paystack_reference', reference)

      // Mark request as paid
      await supabase
        .from('service_requests')
        .update({ connection_fee_paid: true, status: 'accepted' })
        .eq('id', request_id)

      // Get the matched vendor and send contact to buyer via WhatsApp
      const { data: request } = await supabase
        .from('service_requests')
        .select('*, buyers(*), vendors:matched_vendor_id(*)')
        .eq('id', request_id)
        .single()

      if (request?.vendors) {
        await sendVendorContactToBuyer(request.buyers, request.vendors)
      }

      // Redirect to success page
      return reply.redirect(`${process.env.APP_URL}/success?ref=${reference}`)
    } catch (err) {
      fastify.log.error(err)
      return reply.redirect(`${process.env.APP_URL}/error`)
    }
  })

  // Paystack webhook (POST) for server-side confirmation
  fastify.post('/webhook', async (req, reply) => {
    const event = req.body

    if (event.event === 'charge.success') {
      const { reference } = event.data
      // Re-use verify logic
      req.query = { reference }
      // Handle silently — buyer already gets WhatsApp message
    }

    return reply.code(200).send({ received: true })
  })
}
