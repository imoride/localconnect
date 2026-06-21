import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import 'dotenv/config'
import { startWhatsAppBot } from './bot/whatsapp.js'
import vendorRoutes from './routes/vendors.js'
import paymentRoutes from './routes/payments.js'
import authRoutes from './routes/auth.js'

const app = Fastify({ logger: true })

await app.register(cors, { origin: true })
await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } }) // 50MB max

app.register(vendorRoutes,  { prefix: '/api/vendors' })
app.register(paymentRoutes, { prefix: '/api/payments' })
app.register(authRoutes,    { prefix: '/api/auth' })

app.get('/health', async () => ({ status: 'ok', service: 'LocalConnect API', time: new Date() }))

const start = async () => {
  try {
    await app.listen({ port: process.env.PORT || 3000, host: '0.0.0.0' })
    console.log('🚀 LocalConnect API running on port', process.env.PORT || 3000)
    console.log('📱 Starting WhatsApp bot...')
    await startWhatsAppBot()
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

start()
