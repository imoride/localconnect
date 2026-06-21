import { supabase } from '../db/supabase.js'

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

export default async function vendorRoutes(fastify) {
  // Register a new vendor (called from the registration web form)
  fastify.post('/register', async (req, reply) => {
    const {
      full_name, phone, services, area, city, state,
      nin, latitude, longitude, device_info, registration_ip
    } = req.body

    if (!full_name || !phone || !services || !area) {
      return reply.code(400).send({ error: 'Missing required fields' })
    }

    // Check if phone already registered
    const { data: existing } = await supabase
      .from('vendors')
      .select('id')
      .eq('phone', phone)
      .single()

    if (existing) {
      return reply.code(409).send({ error: 'This phone number is already registered' })
    }

    const locationPoint = (latitude && longitude)
      ? `POINT(${longitude} ${latitude})`
      : null

    const { data: vendor, error } = await supabase
      .from('vendors')
      .insert({
        full_name,
        phone,
        services: Array.isArray(services) ? services : [services],
        area,
        city: city || area,
        state: state || 'Abia',
        nin: nin || null,
        location: locationPoint,
        device_info: device_info || null,
        registration_ip: registration_ip || req.ip,
        verified_badge: false,
        is_active: false // activated after manual review
      })
      .select()
      .single()

    if (error) {
      fastify.log.error(error)
      return reply.code(500).send({ error: 'Registration failed. Please try again.' })
    }

    return reply.code(201).send({
      message: 'Registration successful! We will review your profile and activate it within 24 hours.',
      vendor_id: vendor.id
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

  // Toggle vendor availability (vendor marks themselves online/offline)
  fastify.post('/:id/availability', async (req, reply) => {
    const { available } = req.body
    const { phone } = req.body // used to verify ownership

    const { data: vendor } = await supabase
      .from('vendors')
      .select('id, phone')
      .eq('id', req.params.id)
      .single()

    if (!vendor || vendor.phone !== phone) {
      return reply.code(403).send({ error: 'Unauthorized' })
    }

    await supabase
      .from('vendors')
      .update({ is_available: available })
      .eq('id', req.params.id)

    return { message: `You are now ${available ? 'available' : 'unavailable'} for jobs.` }
  })

  // Admin: list all pending (unactivated) vendors for review
  fastify.get('/admin/pending', { preHandler: requireAdmin }, async (req, reply) => {
    const { data } = await supabase
      .from('vendors')
      .select('*')
      .eq('is_active', false)
      .order('created_at', { ascending: false })

    return data || []
  })

  // Admin: activate a vendor after review
  fastify.post('/admin/:id/activate', { preHandler: requireAdmin }, async (req, reply) => {
    await supabase
      .from('vendors')
      .update({ is_active: true })
      .eq('id', req.params.id)

    return { message: 'Vendor activated successfully' }
  })
}
