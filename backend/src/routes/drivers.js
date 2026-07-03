import { supabase } from '../db/supabase.js'

// Phase 3 live-tracking API. A driver opens a private link with their secret
// token (…/driver.html?t=TOKEN) which streams GPS here. This endpoint is a tiny,
// single-purpose door: with a valid token it can ONLY write that one driver's
// location/status — it cannot read other data or touch admin/backend.

// Light per-token rate limit so the public ping endpoint can't be spammed.
const pingHits = new Map() // token -> last ms
const PING_MIN_GAP_MS = 4000

async function driverByToken(token) {
  if (!token || typeof token !== 'string' || token.length < 16) return null
  const { data } = await supabase
    .from('vendors')
    .select('id, full_name, is_active, is_driver, driver_status, vehicle_type, vehicle_color, plate_number')
    .eq('driver_token', token)
    .eq('is_driver', true)
    .maybeSingle()
  if (!data || !data.is_active) return null
  return data
}

function vehicleLabel(d) {
  return [[d.vehicle_color, d.vehicle_type].filter(Boolean).join(' '), d.plate_number].filter(Boolean).join(' · ')
}

export default async function driverRoutes(fastify) {
  // The driver page calls this on load to show who/what it is tracking.
  fastify.get('/me', async (req, reply) => {
    const d = await driverByToken(req.query.t)
    if (!d) return reply.code(401).send({ error: 'Invalid or inactive link' })
    return { name: d.full_name, status: d.driver_status || 'offline', vehicle: vehicleLabel(d) }
  })

  // Live GPS update. Sets the driver online (unless they are mid-trip = busy) and
  // refreshes their location + timestamp.
  fastify.post('/ping', async (req, reply) => {
    const { token, lat, lng } = req.body || {}
    const d = await driverByToken(token)
    if (!d) return reply.code(401).send({ error: 'Invalid or inactive link' })

    const now = Date.now()
    const last = pingHits.get(token) || 0
    if (now - last < PING_MIN_GAP_MS) return { ok: true, throttled: true }
    pingHits.set(token, now)

    const la = Number(lat), ln = Number(lng)
    if (!isFinite(la) || !isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) {
      return reply.code(400).send({ error: 'Invalid coordinates' })
    }

    // Never override a busy (on-trip) driver back to online.
    const status = d.driver_status === 'busy' ? 'busy' : 'online'
    await supabase.from('vendors').update({
      driver_location: `POINT(${ln} ${la})`,
      driver_location_at: new Date().toISOString(),
      driver_status: status
    }).eq('id', d.id)

    return { ok: true, status }
  })

  // Driver taps "Go Offline" on the page.
  fastify.post('/offline', async (req, reply) => {
    const d = await driverByToken((req.body || {}).token)
    if (!d) return reply.code(401).send({ error: 'Invalid or inactive link' })
    await supabase.from('vendors').update({ driver_status: 'offline' }).eq('id', d.id)
    return { ok: true }
  })

  // Driver taps "Start trip" on the page: they mark themselves ON A TRIP so they
  // stop getting new requests while carrying a passenger. Their location still
  // keeps updating (ping preserves 'busy'). Only meaningful when already online.
  fastify.post('/trip', async (req, reply) => {
    const d = await driverByToken((req.body || {}).token)
    if (!d) return reply.code(401).send({ error: 'Invalid or inactive link' })
    if (d.driver_status === 'offline') {
      return reply.code(409).send({ error: 'Go online before starting a trip.' })
    }
    await supabase.from('vendors')
      .update({ driver_status: 'busy', driver_location_at: new Date().toISOString() })
      .eq('id', d.id)
    return { ok: true, status: 'busy' }
  })

  // Driver taps "Trip done": back to ONLINE and able to receive new requests.
  fastify.post('/trip-done', async (req, reply) => {
    const d = await driverByToken((req.body || {}).token)
    if (!d) return reply.code(401).send({ error: 'Invalid or inactive link' })
    await supabase.from('vendors')
      .update({ driver_status: 'online', driver_location_at: new Date().toISOString() })
      .eq('id', d.id)
    return { ok: true, status: 'online' }
  })
}
