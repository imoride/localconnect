import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import 'dotenv/config'
import { startWhatsAppBot, getBotStatus, getQRCodeImage } from './bot/whatsapp.js'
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
  whatsapp: getBotStatus(),
  time: new Date()
}))

// QR Code page — open this in browser after deploying to scan WhatsApp
app.get('/qr', async (req, reply) => {
  const status = getBotStatus()

  if (status.connected) {
    return reply.type('text/html').send(`
      <!DOCTYPE html><html><head><meta charset="UTF-8">
      <meta http-equiv="refresh" content="10">
      <title>LocalConnect Bot</title>
      <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f0fff4;}
      .box{text-align:center;padding:40px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);}
      h2{color:#28a745;}p{color:#555;}</style></head>
      <body><div class="box">
        <div style="font-size:4rem">✅</div>
        <h2>WhatsApp Bot Connected!</h2>
        <p>The LocalConnect bot is live and receiving messages.</p>
        <p style="font-size:0.8rem;color:#aaa">This page refreshes every 10 seconds</p>
      </div></body></html>
    `)
  }

  const qrImage = await getQRCodeImage()

  if (!qrImage) {
    return reply.type('text/html').send(`
      <!DOCTYPE html><html><head><meta charset="UTF-8">
      <meta http-equiv="refresh" content="5">
      <title>LocalConnect — Waiting for QR</title>
      <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#fff9f0;}
      .box{text-align:center;padding:40px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);}
      h2{color:#f0a500;}.spin{font-size:3rem;animation:spin 2s linear infinite;}
      @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}</style></head>
      <body><div class="box">
        <div class="spin">⏳</div>
        <h2>Generating QR Code...</h2>
        <p>Please wait, this page refreshes automatically every 5 seconds.</p>
      </div></body></html>
    `)
  }

  return reply.type('text/html').send(`
    <!DOCTYPE html><html><head><meta charset="UTF-8">
    <meta http-equiv="refresh" content="30">
    <title>LocalConnect — Scan QR Code</title>
    <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#eef1ff;}
    .box{text-align:center;padding:40px;background:white;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.1);max-width:400px;}
    h2{color:#4361ee;}img{width:280px;height:280px;border:4px solid #4361ee;border-radius:12px;margin:16px 0;}
    p{color:#555;font-size:0.9rem;line-height:1.5;}
    .warn{color:#e74c3c;font-size:0.8rem;margin-top:12px;}</style></head>
    <body><div class="box">
      <div style="font-size:2rem">📱</div>
      <h2>Scan to Connect WhatsApp Bot</h2>
      <img src="${qrImage}" alt="WhatsApp QR Code">
      <p>Open WhatsApp on your phone → tap <strong>⋮ Menu</strong> → <strong>Linked Devices</strong> → <strong>Link a Device</strong> → scan this QR code.</p>
      <p class="warn">⚠️ QR expires in ~60 seconds. Page refreshes every 30 seconds automatically.</p>
    </div></body></html>
  `)
})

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
