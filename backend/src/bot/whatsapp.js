import axios from 'axios'

const GRAPH = `https://graph.facebook.com/v20.0`

function cleanPhone(phone) {
  const n = phone.replace(/\D/g, '')
  if (n.startsWith('0')) return `234${n.slice(1)}`
  return n
}

function headers() {
  return {
    'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`,
    'Content-Type': 'application/json'
  }
}

async function post(payload, { rethrow = false } = {}) {
  try {
    await axios.post(
      `${GRAPH}/${process.env.WHATSAPP_PHONE_ID}/messages`,
      { messaging_product: 'whatsapp', ...payload },
      { headers: headers() }
    )
  } catch (err) {
    console.error('WhatsApp API error:', err.response?.data || err.message)
    if (rethrow) throw err
  }
}

// Like sendMessage but throws on delivery failure — used where callers need to
// know the message actually went out (e.g. OTP delivery confirmation).
export async function sendMessageOrThrow(phone, text) {
  await post({ to: cleanPhone(phone), type: 'text', text: { body: text } }, { rethrow: true })
}

// Send a pre-approved WhatsApp message template. Required to start a NEW
// conversation (i.e. when the user has not messaged us in the last 24h) —
// plain text only works inside an open 24-hour customer-service window.
export async function sendTemplate(phone, name, languageCode, components) {
  await post({
    to: cleanPhone(phone),
    type: 'template',
    template: { name, language: { code: languageCode }, components }
  }, { rethrow: true })
}

// Send an OTP using a Meta "authentication" category template. Meta approves
// these within minutes. The same code is passed to the body and to the
// one-tap "copy code" button (set WHATSAPP_OTP_NO_BUTTON=1 if your template
// has no button).
export async function sendOtpTemplate(phone, otp) {
  const name = process.env.WHATSAPP_OTP_TEMPLATE || 'otp_verification'
  const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en_US'
  const components = [
    { type: 'body', parameters: [{ type: 'text', text: String(otp) }] }
  ]
  if (process.env.WHATSAPP_OTP_NO_BUTTON !== '1') {
    components.push({
      type: 'button', sub_type: 'url', index: '0',
      parameters: [{ type: 'text', text: String(otp) }]
    })
  }
  await sendTemplate(phone, name, lang, components)
}

export async function sendMessage(phone, text) {
  await post({ to: cleanPhone(phone), type: 'text', text: { body: text } })
}

export async function sendButtons(phone, text, buttons, opts = {}) {
  const base = {
    to: cleanPhone(phone),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text },
      action: {
        buttons: buttons.slice(0, 3).map(b => ({
          type: 'reply',
          reply: { id: b.id, title: String(b.title || b.text || b.id).slice(0, 20) }
        }))
      }
    }
  }

  // Optional branded image header (e.g. the welcome banner). If the image
  // cannot be sent for any reason, fall back to the plain message so the
  // welcome NEVER fails because of the banner.
  if (opts.headerImage) {
    const withHeader = {
      ...base,
      interactive: { ...base.interactive, header: { type: 'image', image: { link: opts.headerImage } } }
    }
    try {
      await post(withHeader, { rethrow: true })
      return
    } catch (err) {
      console.error('Welcome banner image failed, sending without it:', err.response?.data || err.message)
    }
  }
  await post(base)
}

// Shows a native WhatsApp "Send location" button — the user taps it and WhatsApp
// opens the location picker directly (no need to find the attachment icon).
export async function sendLocationRequest(phone, text) {
  await post({
    to: cleanPhone(phone),
    type: 'interactive',
    interactive: {
      type: 'location_request_message',
      body: { text },
      action: { name: 'send_location' }
    }
  })
}

// Send a downloadable file (e.g. a receipt PDF) as a WhatsApp document.
export async function sendDocument(phone, link, filename, caption) {
  await post({
    to: cleanPhone(phone),
    type: 'document',
    document: { link, filename, ...(caption ? { caption } : {}) }
  })
}

export async function sendList(phone, bodyText, buttonLabel, sections) {
  await post({
    to: cleanPhone(phone),
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: bodyText },
      action: {
        button: (buttonLabel || 'Select').slice(0, 20),
        sections: sections.map(s => ({
          title: (s.title || 'Options').slice(0, 24),
          rows: (s.rows || []).slice(0, 10).map(r => ({
            id: String(r.id || r.rowId).slice(0, 200),
            title: String(r.title || '').slice(0, 24),
            description: String(r.description || '').slice(0, 72)
          }))
        }))
      }
    }
  })
}
