import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} from 'baileys'
import { Boom } from '@hapi/boom'
import qrcodeTerminal from 'qrcode-terminal'
import QRCode from 'qrcode'
import { handleIncomingMessage } from './handler.js'

let sock = null
let currentQR = null       // latest QR string
let botConnected = false

export function getBotStatus() {
  return { connected: botConnected, hasQR: !!currentQR }
}

export async function getQRCodeImage() {
  if (!currentQR) return null
  return await QRCode.toDataURL(currentQR)
}

export async function startWhatsAppBot() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info')
  const { version } = await fetchLatestBaileysVersion()

  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    logger: {
      level: 'silent',
      trace: () => {}, debug: () => {}, info: () => {},
      warn: console.warn, error: console.error, fatal: console.error,
      child: () => ({ trace: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, fatal: () => {} })
    }
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      currentQR = qr
      botConnected = false
      console.log('\n📱 QR Code ready — visit /qr in your browser to scan\n')
      qrcodeTerminal.generate(qr, { small: true })
    }

    if (connection === 'open') {
      currentQR = null
      botConnected = true
      console.log('✅ WhatsApp bot connected and ready')
    }

    if (connection === 'close') {
      botConnected = false
      currentQR = null
      const code = new Boom(lastDisconnect?.error)?.output?.statusCode
      const shouldReconnect = code !== DisconnectReason.loggedOut
      console.log('Connection closed. Code:', code, '— Reconnecting:', shouldReconnect)
      if (shouldReconnect) {
        setTimeout(() => startWhatsAppBot(), 3000)
      }
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const msg of messages) {
      if (msg.key.fromMe) return
      if (!msg.message) return
      const from = msg.key.remoteJid
      if (!from || from.endsWith('@g.us')) return // ignore groups
      try {
        await handleIncomingMessage(from, msg, sock)
      } catch (err) {
        console.error('Handler error:', err.message)
      }
    }
  })

  return sock
}

export async function sendMessage(jid, text) {
  if (!sock) throw new Error('Bot not connected')
  await sock.sendMessage(jid, { text })
}
