import crypto from 'crypto'
import { supabase } from '../db/supabase.js'
import { isPhoneVerified, clearVerifiedPhone, normalizeNgPhone } from './auth.js'

// Guard for admin-only endpoints. Requires an x-admin-key header matching
// ADMIN_API_KEY. Fails closed if the key is not configured.
function requireAdmin(req, reply, done) {
  const provided = req.headers['x-admin-key']
  const expected = process.env.ADMIN_API_KEY
  if (!expected || provided !== expected) {
    reply.code(401).send({ error: 'Unauthorized' })
    return
  }
  done()
}

// Lightweight per-IP rate limiter for the public (unauthenticated) endpoints, to
// stop scripted abuse without affecting real users. In-memory + fail-open: if
// anything goes wrong it lets the request through, so it can never cause an
// outage. Limits are generous — a normal person won't reach them.
const rateBuckets = new Map() // key -> { count, resetAt }
function clientIpOf(req) {
  return req.headers['cf-connecting-ip']
    || (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || req.ip
}
function rateLimit(name, max, windowMs) {
  return function (req, reply, done) {
    try {
      const id = `${name}:${clientIpOf(req)}`
      const now = Date.now()
      let b = rateBuckets.get(id)
      if (!b || now > b.resetAt) { b = { count: 0, resetAt: now + windowMs }; rateBuckets.set(id, b) }
      b.count++
      if (b.count > max) {
        reply.code(429).send({ error: 'Too many requests. Please wait a moment and try again.' })
        return
      }
    } catch { /* fail open — never block a real user because of the limiter */ }
    done()
  }
}
// Prune expired buckets every 10 min so the map can't grow without bound.
setInterval(() => {
  const now = Date.now()
  for (const [k, b] of rateBuckets) if (now > b.resetAt) rateBuckets.delete(k)
}, 10 * 60 * 1000).unref?.()

// Approximate centre [lat, lng] of each state the form offers — used as a
// fallback location when a vendor's phone cannot share GPS.
const STATE_CENTERS = {
  'Abia': [5.4527, 7.5248], 'Anambra': [6.2209, 6.9370], 'Enugu': [6.4584, 7.5464],
  'Imo': [5.4836, 7.0259], 'Rivers': [4.8156, 7.0498], 'Lagos': [6.5244, 3.3792],
  'Abuja': [9.0579, 7.4951], 'FCT': [9.0579, 7.4951], 'Delta': [5.5320, 5.8987],
  'Cross River': [5.8702, 8.5988], 'Akwa Ibom': [5.0078, 7.8537]
}

const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'video/webm': 'webm', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
  'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a'
}

// Upload one media file to the public vendor-media bucket; returns its public URL.
async function uploadMedia(folder, kind, file, fastify) {
  if (!file || !file.buffer?.length) return null
  const ext = MIME_EXT[file.mimetype] || (file.filename?.split('.').pop()) || 'bin'
  const path = `${folder}/${kind}.${ext}`
  const { error } = await supabase.storage
    .from('vendor-media')
    .upload(path, file.buffer, { contentType: file.mimetype, upsert: true })
  if (error) { fastify.log.error(error); return null }
  const { data } = supabase.storage.from('vendor-media').getPublicUrl(path)
  return data?.publicUrl || null
}

export default async function vendorRoutes(fastify) {
  // Public: the live service catalog, grouped by category (single source of truth
  // for both the registration form and the WhatsApp bot).
  fastify.get('/services', async (req, reply) => {
    const { data } = await supabase
      .from('service_types')
      .select('name, display_name, category')
      .eq('is_active', true)
      .order('category', { ascending: true })
      .order('display_name', { ascending: true })

    const grouped = {}
    for (const s of (data || [])) {
      (grouped[s.category] ||= []).push({ key: s.name, label: s.display_name })
    }
    return Object.entries(grouped).map(([category, items]) => ({ category, items }))
  })

  // Quick public check so the form can tell someone "you've already registered"
  // as soon as they type their number. Returns a status only (no personal data),
  // and never reveals a ban (a banned number looks the same as 'registered').
  fastify.get('/check-phone', { preHandler: rateLimit('check-phone', 40, 60 * 1000) }, async (req, reply) => {
    const formatted = normalizeNgPhone(req.query.phone || '')
    if (!formatted) return { status: 'new' }
    const { data } = await supabase
      .from('vendors').select('is_rejected, is_banned').eq('phone', formatted).maybeSingle()
    if (!data) return { status: 'new' }
    if (data.is_rejected && !data.is_banned) return { status: 'reapply' }
    return { status: 'registered' }
  })

  // An already-registered vendor updates their location (e.g. after moving) from
  // the web form — no need to re-register everything.
  fastify.post('/update-location', { preHandler: rateLimit('update-location', 15, 5 * 60 * 1000) }, async (req, reply) => {
    const { phone, latitude, longitude } = req.body || {}
    const formatted = normalizeNgPhone(phone)
    if (!formatted) return reply.code(400).send({ error: 'Enter a valid Nigerian phone number' })
    const la = Number(latitude), ln = Number(longitude)
    if (!isFinite(la) || !isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) {
      return reply.code(400).send({ error: 'Invalid location' })
    }
    const { data } = await supabase.from('vendors').select('id, is_banned').eq('phone', formatted).maybeSingle()
    if (!data || data.is_banned) return reply.code(404).send({ error: 'No profile found for this number.' })
    await supabase.from('vendors').update({
      location: `POINT(${ln} ${la})`, latitude: la, longitude: ln, location_precise: true
    }).eq('id', data.id)
    return { ok: true }
  })

  // Register a new vendor (called from the registration web form as multipart/form-data)
  fastify.post('/register', { preHandler: rateLimit('register', 20, 10 * 60 * 1000) }, async (req, reply) => {
    if (!req.isMultipart()) {
      return reply.code(400).send({ error: 'Expected a multipart form submission' })
    }

    const fields = {}
    const services = []
    const uploads = {}

    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          const buffer = await part.toBuffer()
          if (buffer.length > 0) {
            uploads[part.fieldname] = { buffer, mimetype: part.mimetype, filename: part.filename }
          }
        } else if (part.fieldname === 'services') {
          services.push(part.value)
        } else {
          fields[part.fieldname] = part.value
        }
      }
    } catch (err) {
      fastify.log.error(err)
      return reply.code(400).send({ error: 'Could not read the form. Each file must be under 50MB.' })
    }

    const { full_name, phone, area, city, state, nin, latitude, longitude, device_info, other_service,
            vehicle_type, vehicle_make, vehicle_color, plate_number } = fields
    if (other_service) services.push(other_service)

    // A vendor is a "driver" if they filled in vehicle details. Drivers get the
    // online/offline + live-location abilities; everyone else does not.
    const isDriver = !!((vehicle_type && vehicle_type.trim()) || (plate_number && plate_number.trim()))

    // NIN is REQUIRED only for e-hailing drivers and dispatch riders (they carry
    // people / packages). It stays optional for everyone else, including car
    // rental / keke owners who aren't doing live ride-hailing.
    const NIN_REQUIRED_SERVICES = ['ride_hailing', 'ride_hailing_keke', 'ride_hailing_bus', 'dispatch_rider']
    const ninRequired = services.some(s => NIN_REQUIRED_SERVICES.includes(s))

    // All of these are mandatory (NIN stays optional). Reject incomplete
    // registrations server-side too, so the form can't be bypassed.
    if (!full_name || !phone || services.length === 0 || !area || !city || !state) {
      return reply.code(400).send({ error: 'Please provide your name, phone, at least one service, area, city and state.' })
    }
    // Face photo, video AND voice note are all mandatory. We also sanity-check the
    // sizes: a truncated/half-uploaded file (the cause of "broken photo" records)
    // is far smaller than a real phone photo/recording, so reject those and ask the
    // vendor to retry rather than saving a broken profile.
    if (!uploads.photo || uploads.photo.buffer.length < 2048) {
      return reply.code(400).send({ error: 'Your face photo did not upload completely. Please check your internet and try again.' })
    }
    if (!uploads.video || uploads.video.buffer.length < 4096) {
      return reply.code(400).send({ error: 'Your video did not upload completely. Please check your internet and try again.' })
    }
    if (!uploads.voice_note || uploads.voice_note.buffer.length < 1024) {
      return reply.code(400).send({ error: 'Your voice note did not upload completely. Please record it again and try again.' })
    }

    if (ninRequired && !/^\d{11}$/.test(String(nin || '').replace(/\s/g, ''))) {
      return reply.code(400).send({ error: 'Ride-hailing drivers and dispatch riders must provide a valid 11-digit NIN. This keeps riders safe.' })
    }

    const formattedPhone = normalizeNgPhone(phone)
    if (!formattedPhone) return reply.code(400).send({ error: 'Enter a valid Nigerian phone number' })

    // WhatsApp OTP verification. Disabled by default because OTP delivery is not
    // yet reliable (template pending) and it was blocking real registrations. The
    // manual review of each vendor's photo + video is the real safety gate. Set
    // REQUIRE_VENDOR_OTP=1 to turn OTP back on once WhatsApp delivery is reliable.
    if (process.env.REQUIRE_VENDOR_OTP === '1' && !(await isPhoneVerified(formattedPhone))) {
      return reply.code(403).send({ error: 'Please verify your phone with the code we sent before registering.' })
    }

    // If this phone already has a record, decide whether a re-application is allowed.
    // - Banned scammer: never let them back in, and keep their record as evidence.
    //   (Silent — we don't reveal the ban.)
    // - Previously rejected (e.g. blurry photo): allow a fresh re-application, which
    //   updates their existing record below (a second chance).
    // - Active / pending: already on the platform, block as duplicate.
    const { data: existing } = await supabase
      .from('vendors')
      .select('id, is_banned, is_rejected')
      .eq('phone', formattedPhone)
      .maybeSingle()
    if (existing && (existing.is_banned || !existing.is_rejected)) {
      return reply.code(409).send({ error: 'You have already registered with this number before. There is no need to register again.' })
    }
    const isReapplication = !!(existing && existing.is_rejected)

    // Stop one person registering twice under a DIFFERENT phone number: if their
    // NIN is already on another profile that isn't a rejected/abandoned one,
    // block it. (Only works when a NIN is given — the admin's photo/video review
    // is the backstop for people who don't provide one.)
    const cleanNin = String(nin || '').replace(/\D/g, '')
    if (/^\d{11}$/.test(cleanNin)) {
      const { data: ninRows } = await supabase
        .from('vendors').select('id, is_rejected').eq('nin', cleanNin).neq('phone', formattedPhone)
      if ((ninRows || []).some(r => !r.is_rejected)) {
        return reply.code(409).send({ error: 'This NIN is already registered. Each person can register once — please use the phone number you first registered with.' })
      }
    }

    // Store the KYC media in the vendor-media bucket
    const folder = `${formattedPhone}-${Date.now()}`
    const [photo_url, video_url, voice_note_url, business_photo_url, license_photo_url] = await Promise.all([
      uploadMedia(folder, 'photo', uploads.photo, fastify),
      uploadMedia(folder, 'video', uploads.video, fastify),
      uploadMedia(folder, 'voice', uploads.voice_note, fastify),
      // Optional: a photo of the shop / vehicle / product. The face photo above
      // is still required for everyone — this is extra context, not a substitute.
      uploadMedia(folder, 'business', uploads.business_photo, fastify),
      // Optional: driver's licence / vehicle photo (drivers only).
      uploadMedia(folder, 'license', uploads.license_photo, fastify)
    ])

    // If any REQUIRED upload silently failed (storage error / dropped connection),
    // do not create a broken profile — tell the vendor to retry. This is what
    // previously produced records with a missing/broken face photo.
    if (!photo_url || !video_url || !voice_note_url) {
      return reply.code(502).send({ error: 'We could not save all your files (photo, video and voice note). Please check your internet and submit again.' })
    }

    let parsedDevice = null
    try { parsedDevice = device_info ? JSON.parse(device_info) : null } catch {}

    // GPS is preferred. If the phone could not provide it, fall back to the
    // centre of the vendor's state so they still appear in nearby searches.
    let lat = latitude ? Number(latitude) : null
    let lng = longitude ? Number(longitude) : null
    // Precise only when the phone actually shared real GPS — NOT when we fall back
    // to the state centre. Drives whether we show an exact distance to buyers.
    const locationPrecise = !!(lat && lng && isFinite(lat) && isFinite(lng))
    if ((!lat || !lng) && state && STATE_CENTERS[state]) {
      [lat, lng] = STATE_CENTERS[state]
    }
    const locationPoint = (lat && lng) ? `POINT(${lng} ${lat})` : null

    // Real visitor IP: behind Cloudflare + Render, req.ip is an internal proxy
    // address (10.x). The true client IP is in these headers.
    const clientIp = req.headers['cf-connecting-ip']
      || (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
      || req.ip

    const vendorData = {
      full_name,
      phone: formattedPhone,
      whatsapp_phone: formattedPhone,
      phone_verified: true,
      services,
      area,
      city: city || area,
      state: state || 'Abia',
      nin: nin || null,
      photo_url,
      video_url,
      voice_note_url,
      business_photo_url,
      is_driver: isDriver,
      vehicle_type: vehicle_type || null,
      vehicle_make: vehicle_make || null,
      vehicle_color: vehicle_color || null,
      plate_number: plate_number || null,
      license_photo_url,
      driver_status: isDriver ? 'offline' : null,
      driver_token: isDriver ? crypto.randomBytes(24).toString('hex') : null,
      location: locationPoint,
      latitude: lat,
      longitude: lng,
      location_precise: locationPrecise,
      device_info: parsedDevice,
      registration_ip: clientIp,
      verified_badge: /^\d{11}$/.test(cleanNin), // NIN provided => Verified badge
      is_active: false // activated after manual review
    }

    let vendor, error
    if (isReapplication) {
      // Second chance: refresh the rejected record with the new details, clear the
      // rejection, and send it back to the pending queue for fresh review.
      vendorData.is_rejected = false
      vendorData.activation_notified = false
      ;({ data: vendor, error } = await supabase
        .from('vendors').update(vendorData).eq('id', existing.id).select().single())
    } else {
      ;({ data: vendor, error } = await supabase
        .from('vendors').insert(vendorData).select().single())
    }

    if (error) {
      fastify.log.error(error)
      return reply.code(500).send({ error: 'Registration failed. Please try again.' })
    }

    await clearVerifiedPhone(formattedPhone)

    // Send a WhatsApp confirmation so the vendor knows what happens next.
    // Best-effort: never let a delivery hiccup fail the registration itself.
    try {
      const first = (full_name || '').split(' ')[0] || 'there'
      const { sendMessage } = await import('../bot/whatsapp.js')
      await sendMessage(formattedPhone,
        `Thank you for registering with *LocalConnect*, ${first}! 🎉\n\n` +
        `✅ Your application has been received` + (vendor.code ? ` (ID: *${vendor.code}*)` : '') + `.\n\n` +
        `*What happens next:*\n` +
        `1. Our team reviews your photo and video.\n` +
        `2. We activate your profile *within 24 hours*.\n` +
        `3. You'll get a message right here the moment you're approved — then customers near you can find you.\n\n` +
        `📌 Keep your WhatsApp notifications ON so you never miss a customer. Welcome aboard!`)
    } catch (err) {
      fastify.log.warn({ whatsapp: err.response?.data || err.message }, 'registration confirmation message failed (non-fatal)')
    }

    return reply.code(201).send({
      message: 'Registration successful! We will review your profile and activate it within 24 hours.',
      vendor_id: vendor.id,
      code: vendor.code
    })
  })

  // Get vendor profile (public — for buyers viewing a match)
  fastify.get('/:id', async (req, reply) => {
    const { data: vendor } = await supabase
      .from('vendors')
      .select('id, full_name, services, area, city, rating, total_jobs, nin_verified, verified_badge, photo_url')
      .eq('id', req.params.id)
      .eq('is_active', true)
      .single()

    if (!vendor) return reply.code(404).send({ error: 'Vendor not found' })
    return vendor
  })

  // Toggle vendor availability — admin-only until proper vendor auth exists
  fastify.post('/:id/availability', { preHandler: requireAdmin }, async (req, reply) => {
    const { available } = req.body

    const { data: vendor } = await supabase
      .from('vendors')
      .update({ is_available: available })
      .eq('id', req.params.id)
      .select('is_available')
      .single()

    if (!vendor) return reply.code(404).send({ error: 'Vendor not found' })
    return { message: `Vendor is now ${available ? 'available' : 'unavailable'} for jobs.` }
  })

  // Admin: list all pending (unactivated) vendors for review
  fastify.get('/admin/pending', { preHandler: requireAdmin }, async (req, reply) => {
    const { data } = await supabase
      .from('vendors')
      .select('*')
      .eq('is_active', false)
      .order('created_at', { ascending: false })

    // Show only NEW applications: not rejected, not banned, and not a vendor who
    // was already reviewed/activated before (a suspended vendor must not reappear
    // in the pending review queue).
    return (data || []).filter(v => !v.is_rejected && !v.is_banned && !v.ever_activated)
  })

  // Admin: activate a vendor after review
  fastify.post('/admin/:id/activate', { preHandler: requireAdmin }, async (req, reply) => {
    await supabase
      .from('vendors')
      .update({ is_active: true, is_rejected: false, is_banned: false, ever_activated: true })
      .eq('id', req.params.id)

    return { message: 'Vendor activated successfully' }
  })

  // Admin: list/search vendors by status (all | active | pending | rejected | banned)
  fastify.get('/admin/vendors', { preHandler: requireAdmin }, async (req, reply) => {
    const status = String(req.query.status || 'all').toLowerCase()
    const q = String(req.query.q || '').trim()
    let query = supabase.from('vendors').select('*').order('created_at', { ascending: false }).limit(400)
    if (status === 'active') query = query.eq('is_active', true)
    else if (status === 'pending') query = query.eq('is_active', false).neq('is_rejected', true).neq('is_banned', true)
    else if (status === 'rejected') query = query.eq('is_rejected', true)
    else if (status === 'banned') query = query.eq('is_banned', true)
    const { data } = await query
    let rows = data || []
    if (q) {
      const ql = q.toLowerCase()
      rows = rows.filter(v =>
        (v.full_name || '').toLowerCase().includes(ql) ||
        (v.phone || '').includes(q) ||
        (v.area || '').toLowerCase().includes(ql) ||
        (v.city || '').toLowerCase().includes(ql))
    }
    return rows
  })

  // Admin: list all drivers with their live status / vehicle.
  fastify.get('/admin/drivers', { preHandler: requireAdmin }, async (req, reply) => {
    const { data } = await supabase
      .from('vendors').select('*').eq('is_driver', true)
      .order('created_at', { ascending: false }).limit(400)
    return data || []
  })

  // Admin moderation. We NEVER hard-delete a vendor — their record and media are
  // kept as fraud evidence. "Remove" = ban (silent), and everything is reversible
  // via restore.
  async function setVendorState(id, patch) {
    const { data } = await supabase.from('vendors').update(patch).eq('id', id).select('id').maybeSingle()
    return !!data
  }
  fastify.post('/admin/:id/reject', { preHandler: requireAdmin }, async (req, reply) => {
    return (await setVendorState(req.params.id, { is_active: false, is_rejected: true }))
      ? { ok: true } : reply.code(404).send({ error: 'Vendor not found' })
  })
  fastify.post('/admin/:id/suspend', { preHandler: requireAdmin }, async (req, reply) => {
    return (await setVendorState(req.params.id, { is_active: false }))
      ? { ok: true } : reply.code(404).send({ error: 'Vendor not found' })
  })
  fastify.post('/admin/:id/ban', { preHandler: requireAdmin }, async (req, reply) => {
    // Silent: a banned scammer is never messaged, and their evidence is kept.
    return (await setVendorState(req.params.id, { is_active: false, is_banned: true, driver_status: 'offline' }))
      ? { ok: true } : reply.code(404).send({ error: 'Vendor not found' })
  })
  fastify.post('/admin/:id/restore', { preHandler: requireAdmin }, async (req, reply) => {
    return (await setVendorState(req.params.id, { is_active: true, is_rejected: false, is_banned: false }))
      ? { ok: true } : reply.code(404).send({ error: 'Vendor not found' })
  })

  // Send the "you're approved" WhatsApp message to a vendor. Called by the admin
  // dashboard right after it activates a vendor. Idempotent: it only sends if the
  // vendor is active and hasn't been notified yet, so it can never spam or
  // pre-send. No admin key needed for this reason.
  fastify.post('/:id/notify-activation', async (req, reply) => {
    const { data: v } = await supabase
      .from('vendors')
      .select('id, full_name, phone, is_active, activation_notified, is_driver')
      .eq('id', req.params.id)
      .maybeSingle()

    if (!v) return reply.code(404).send({ error: 'Vendor not found' })
    if (!v.is_active || v.activation_notified) return { ok: true, skipped: true }

    const driverGuide = v.is_driver
      ? `\n\n🚗 *You're a driver — here's how to get rides:*\n1. Open this chat and tap *🟢 Go Online*.\n2. Share your *current location* so nearby customers can find you.\n3. When you move to a new area, share your location again to update.\n4. After a trip, reply *DONE*. To stop for the day, reply *OFFLINE*.\n\n📡 For *automatic* tracking (like Uber), reply *LINK* and keep the page open while you drive.`
      : `\n\nYou will now receive job notifications when customers near you need your service.`

    const { sendMessage } = await import('../bot/whatsapp.js')
    await sendMessage(v.phone,
      `Congratulations *${v.full_name}*! 🎉\n\nYour LocalConnect profile has been *approved and activated*.${driverGuide}\n\n🧾 Tip: after any job, type *RECEIPT* to send your customer a receipt.\n\nMake sure your WhatsApp notifications are on. Welcome to LocalConnect!`)
    await supabase.from('vendors').update({ activation_notified: true }).eq('id', v.id)
    return { ok: true }
  })

  // Notify a vendor of a moderation action (reject / suspend / restore). Each
  // message is only sent if it matches the vendor's ACTUAL current state, and a
  // 60s throttle prevents repeats — so this open endpoint can't be abused to spam.
  // Banning a scammer never calls this, so scammers are never tipped off.
  fastify.post('/:id/notify', async (req, reply) => {
    const action = String(req.body?.action || '').toLowerCase()
    const { data: v } = await supabase
      .from('vendors')
      .select('id, full_name, phone, is_active, is_rejected, is_banned, last_notified_at')
      .eq('id', req.params.id)
      .maybeSingle()
    if (!v) return reply.code(404).send({ error: 'Vendor not found' })
    if (v.last_notified_at && Date.now() - new Date(v.last_notified_at).getTime() < 60000) {
      return { ok: true, throttled: true }
    }

    const first = (v.full_name || '').split(' ')[0]
    const regUrl = (process.env.REGISTRATION_URL || 'https://www.joinlocalconnect.com') + '/register.html'
    let msg = null
    if (action === 'rejected' && v.is_rejected && !v.is_banned) {
      msg = `Hi ${first}, thank you for applying to *LocalConnect*. Unfortunately your vendor application was *not approved* this time — usually due to unclear photos or an incomplete video introduction.\n\nYou are welcome to re-apply with clearer details here:\n${regUrl}`
    } else if (action === 'suspended' && !v.is_active && !v.is_rejected) {
      msg = `Hi ${first}, your *LocalConnect* vendor profile has been *paused*, so you won't receive new jobs for now. If you believe this is a mistake, please contact support.`
    } else if (action === 'restored' && v.is_active) {
      msg = `Good news ${first}! Your *LocalConnect* vendor profile is *active again*. 🎉 You will start receiving job notifications near you.`
    }
    if (!msg) return { ok: true, skipped: true }

    const { sendMessage } = await import('../bot/whatsapp.js')
    await sendMessage(v.phone, msg)
    await supabase.from('vendors').update({ last_notified_at: new Date().toISOString() }).eq('id', v.id)
    return { ok: true }
  })
}
