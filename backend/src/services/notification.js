import axios from 'axios'
import 'dotenv/config'

const TERMII_URL = 'https://api.ng.termii.com/api/sms/send'

export async function notifyVendor(vendor, request, dispatchLogId) {
  const message = buildVendorMessage(vendor, request, dispatchLogId)
  const phone = vendor.whatsapp_phone || vendor.phone

  const tasks = [sendWhatsAppToVendor(phone, message)]
  // SMS is an optional secondary channel — only attempt it when Termii is
  // actually configured (otherwise it just fails silently and wastes time).
  if (process.env.TERMII_API_KEY && process.env.ENABLE_SMS === '1') {
    tasks.push(sendSMS(vendor.phone, message))
  }
  await Promise.allSettled(tasks)
}

function buildVendorMessage(vendor, request, dispatchLogId) {
  return `Hi ${vendor.full_name.split(' ')[0]}! 👋

Someone near you needs a *${formatService(request.service_type)}*.

📍 Area: ${request.location_address}
📝 Details: ${request.description || 'No extra details'}

Are you available for this job?

Reply *YES* or *NO* — you have *10 minutes* to respond.

Reply: YES ${dispatchLogId}
or: NO ${dispatchLogId}`
}

export async function notifyBuyerVendorAccepted(buyer, vendor, jobId) {
  const fee = process.env.CONNECTION_FEE_NAIRA || 500
  const message = `Good news! 🎉 *${vendor.full_name}* accepted your request.
${vendor.rating > 0 ? `⭐ ${vendor.rating}/5` : 'New vendor'}${vendor.nin_verified ? ' · ✅ Verified' : ''}

To unlock their phone number, pay a one-time *₦${fee}* connection fee to LocalConnect:
${buildPaymentLink(buyer, jobId)}

The moment you pay, we send you their contact. You then agree the job and price *directly with them*.

ℹ️ The ₦${fee} only connects you to the vendor. You are *not* paying the vendor through us — you settle the job price with them yourself.`

  await sendWhatsAppToVendor(buyer.phone, message)
}

export async function notifyBuyerNoVendors(buyer, serviceType, availableVendors) {
  if (availableVendors.length === 0) {
    const message = `Sorry, we couldn't find any available *${formatService(serviceType)}* vendors in your area right now.

Please try again later or try a different service.

Type *HELP* to see what services are available near you.`
    return await sendWhatsAppToVendor(buyer.phone, message)
  }

  const vendorList = availableVendors
    .slice(0, 5)
    .map((v, i) => `${i + 1}. ${v.full_name} — ${v.distance_km.toFixed(1)}km away ${v.nin_verified ? '✅' : ''}`)
    .join('\n')

  const message = `No vendor responded in time. Here are *${formatService(serviceType)}* vendors in your area:

${vendorList}

Reply with the number to select one (e.g. reply *1* to pick the first vendor).`

  await sendWhatsAppToVendor(buyer.phone, message)
}

export async function sendVendorContactToBuyer(buyer, vendor) {
  const message = `✅ Payment confirmed!

Here is your vendor's contact:

*${vendor.full_name}*
📞 ${vendor.phone}
${vendor.whatsapp_phone ? `💬 WhatsApp: ${vendor.whatsapp_phone}` : ''}

Please reach out to them directly to discuss the job details and agree on a price.

🧾 *Important:* When you pay the vendor, always ask them for a *LocalConnect receipt* and keep it. It's your proof of payment if anything goes wrong.

⚠️ Can't reach an agreement? Reply *SWITCH* within *15 minutes* to pick another vendor at *no extra charge*. After that the connection is locked.

Once the job is done, reply *RATE* to rate your vendor. This helps other people on the platform. 🙏`

  await sendWhatsAppToVendor(buyer.phone, message)
}

async function sendWhatsAppToVendor(phone, message) {
  const { sendMessage } = await import('../bot/whatsapp.js')
  await sendMessage(phone, message)
}

async function sendSMS(phone, message) {
  try {
    await axios.post(TERMII_URL, {
      to: formatPhoneForSMS(phone),
      from: process.env.TERMII_SENDER_ID,
      sms: message,
      type: 'plain',
      api_key: process.env.TERMII_API_KEY,
      channel: 'generic'
    })
  } catch (err) {
    console.error('SMS failed:', err.message)
    // Don't throw — SMS is secondary to WhatsApp
  }
}

function buildPaymentLink(buyer, jobId) {
  // Live API is at -779p; correct a blank or the old wrong (-api) domain.
  let base = (process.env.APP_URL || '').trim().replace(/\/+$/, '')
  if (!base || base.includes('localconnect-api.onrender.com') || base.includes('localconnect-779p.onrender.com')) base = 'https://api.joinlocalconnect.com'
  return `${base}/api/payments/pay?job=${jobId}&phone=${buyer.phone}`
}

function formatPhoneForWhatsApp(phone) {
  const cleaned = phone.replace(/\D/g, '')
  if (cleaned.startsWith('0')) return `234${cleaned.slice(1)}@s.whatsapp.net`
  if (cleaned.startsWith('234')) return `${cleaned}@s.whatsapp.net`
  return `${cleaned}@s.whatsapp.net`
}

function formatPhoneForSMS(phone) {
  const cleaned = phone.replace(/\D/g, '')
  if (cleaned.startsWith('0')) return `234${cleaned.slice(1)}`
  return cleaned
}

function formatService(service) {
  const map = {
    plumber: 'Plumber',
    electrician: 'Electrician',
    cleaner: 'Cleaner',
    painter: 'Painter',
    ac_technician: 'AC Technician',
    carpenter: 'Carpenter',
    catering: 'Caterer',
    tailor: 'Tailor',
    dispatch_rider: 'Dispatch Rider',
    lesson_teacher: 'Lesson Teacher',
    phone_repair: 'Phone/Laptop Repair',
    laundry: 'Laundry',
    makeup_artist: 'Makeup Artist',
    barber: 'Barber',
    photographer: 'Photographer',
    event_decoration: 'Event Decorator',
    generator_repair: 'Generator Repair',
    welder: 'Welder'
  }
  return map[service] || service
}
