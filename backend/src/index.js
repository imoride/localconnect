import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import 'dotenv/config'
import { handleIncomingMessage } from './bot/handler.js'
import vendorRoutes from './routes/vendors.js'
import paymentRoutes from './routes/payments.js'
import authRoutes from './routes/auth.js'

const app = Fastify({ logger: true })

await app.register(cors, { origin: true })
await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } })

app.register(vendorRoutes,  { prefix: '/api/vendors' })
app.register(paymentRoutes, { prefix: '/api/payments' })
app.register(authRoutes,    { prefix: '/api/auth' })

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

// Meta webhook — incoming WhatsApp messages land here
app.post('/webhook', {
  config: { rawBody: true }
}, async (req, reply) => {
  try {
    const body = req.body
    if (body?.object !== 'whatsapp_business_account') return reply.status(404).send()

    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value
        if (!value?.messages?.length) continue

        for (const msg of value.messages) {
          // Run without awaiting so Meta gets a fast 200 response
          handleIncomingMessage(msg.from, msg).catch(err =>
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
