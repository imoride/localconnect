import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import crypto from 'crypto'
import 'dotenv/config'
import { handleIncomingMessage } from './bot/handler.js'
import vendorRoutes from './routes/vendors.js'
import paymentRoutes from './routes/payments.js'
import authRoutes from './routes/auth.js'
import invoiceRoutes from './routes/invoice.js'
import receiptRoutes from './routes/receipts.js'
import driverRoutes from './routes/drivers.js'
import reviewRoutes from './routes/reviews.js'

const app = Fastify({ logger: true })

// Capture the raw JSON body (needed for Paystack webhook signature verification)
// while still exposing the parsed object on req.body as usual.
app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
  req.rawBody = body
  if (!body || body.length === 0) return done(null, {})
  try {
    done(null, JSON.parse(body.toString('utf8')))
  } catch (err) {
    err.statusCode = 400
    done(err, undefined)
  }
})

// Allowed browser origins (the static front-ends). Webhooks are server-to-server
// and unaffected by CORS.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'https://www.joinlocalconnect.com,https://joinlocalconnect.com,https://admin.joinlocalconnect.com,https://localconnect-registration.onrender.com,https://localconnect-admin.onrender.com')
  .split(',').map(o => o.trim()).filter(Boolean)

await app.register(cors, {
  origin: (origin, cb) => {
    // allow same-origin / curl / mobile (no origin header) and whitelisted sites
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true)
    cb(null, false)
  }
})
await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } })

app.register(vendorRoutes,  { prefix: '/api/vendors' })
app.register(paymentRoutes, { prefix: '/api/payments' })
app.register(authRoutes,    { prefix: '/api/auth' })
app.register(invoiceRoutes, { prefix: '/api/invoice' })
app.register(receiptRoutes, { prefix: '/api/receipts' })
app.register(driverRoutes,  { prefix: '/api/drivers' })
app.register(reviewRoutes,  { prefix: '/api/reviews' })

app.get('/health', async () => ({
  status: 'ok',
  service: 'LocalConnect API',
  time: new Date()
}))

// Meta webhook verification — Facebook calls this when you set up the webhook
app.get('/webhook', async (req, reply) => {
  const mode      = req.query['hub.mode']
  const token     = req.query['hub.verify_token']
  const challenge = req.query['hub.challenge']

  if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    console.log('Webhook verified by Meta ✅')
    return reply.send(challenge)
  }
  return reply.status(403).send('Forbidden')
})

// Verify that a POST /webhook really came from Meta. Meta signs the raw request
// body with an HMAC-SHA256 keyed by the app secret and sends it as the
// X-Hub-Signature-256 header. Without this check, anyone who knows the webhook
// URL could forge a message — including one that appears to come from an admin
// phone number — and trigger admin commands. Enforced when META_APP_SECRET is
// set; if it is not configured yet we log a loud warning but still accept, so
// the live bot is never silently broken before the secret is added.
const META_APP_SECRET = process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || ''
function metaSignatureValid(req) {
  if (!META_APP_SECRET) {
    console.warn('⚠️  META_APP_SECRET is not set — webhook requests are NOT being verified. Set it ASAP.')
    return true // not configured: allow but warn
  }
  const sig = req.headers['x-hub-signature-256']
  if (!sig || !req.rawBody) return false
  const expected = 'sha256=' + crypto.createHmac('sha256', META_APP_SECRET).update(req.rawBody).digest('hex')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

// Meta webhook — incoming WhatsApp messages land here
app.post('/webhook', {
  config: { rawBody: true }
}, async (req, reply) => {
  try {
    // Reject forged requests before processing anything
    if (!metaSignatureValid(req)) {
      console.warn('Rejected webhook with invalid/missing signature from', req.ip)
      return reply.status(401).send({ error: 'Invalid signature' })
    }

    const body = req.body
    if (body?.object !== 'whatsapp_business_account') return reply.status(404).send()

    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value
        if (!value?.messages?.length) continue

        // Extract the sender's WhatsApp display name (contacts array mirrors messages array)
        const contacts = value.contacts || []
        for (let i = 0; i < value.messages.length; i++) {
          const msg = value.messages[i]
          const displayName = contacts[i]?.profile?.name || contacts[0]?.profile?.name || null
          // Run without awaiting so Meta gets a fast 200 response
          handleIncomingMessage(msg.from, msg, displayName).catch(err =>
            console.error('Handler error:', err.message)
          )
        }
      }
    }

    return reply.status(200).send({ status: 'ok' })
  } catch (err) {
    console.error('Webhook error:', err.message)
    return reply.status(200).send({ status: 'ok' }) // always 200 so Meta doesn't retry
  }
})

const start = async () => {
  try {
    await app.listen({ port: process.env.PORT || 3000, host: '0.0.0.0' })
    console.log('🚀 LocalConnect API running on port', process.env.PORT || 3000)
    console.log('📱 Webhook ready at /webhook')
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

start()
