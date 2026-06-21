import { supabase } from '../db/supabase.js'
import { notifyVendor } from './notification.js'

const DISPATCH_TIMEOUT_MS = 10 * 60 * 1000 // 10 minutes
const MAX_SEARCH_RADIUS_KM = 10

export async function findAndDispatch(requestId) {
  const { data: request } = await supabase
    .from('service_requests')
    .select('*, buyers(*)')
    .eq('id', requestId)
    .single()

  if (!request) throw new Error('Request not found')

  const vendors = await getNearbyVendors(
    request.location,
    request.service_type,
    MAX_SEARCH_RADIUS_KM
  )

  if (vendors.length === 0) {
    return { status: 'no_vendors', vendors: [] }
  }

  // Dispatch to nearest vendor first
  await dispatchToVendor(request, vendors[0], vendors.slice(1))
  return { status: 'dispatched', vendor: vendors[0] }
}

async function getNearbyVendors(location, serviceType, radiusKm) {
  // PostGIS query — finds vendors within radius, ordered by distance
  const { data, error } = await supabase.rpc('vendors_near_location', {
    lat: location.coordinates[1],
    lng: location.coordinates[0],
    service: serviceType,
    radius_km: radiusKm
  })

  if (error) throw error
  return data || []
}

async function dispatchToVendor(request, vendor, remainingVendors) {
  // Log this dispatch attempt
  const { data: log } = await supabase
    .from('dispatch_log')
    .insert({
      request_id: request.id,
      vendor_id: vendor.id,
      distance_km: vendor.distance_km
    })
    .select()
    .single()

  // Send WhatsApp + SMS notification to vendor
  await notifyVendor(vendor, request, log.id)

  // Start 10-minute timer — if no response, try next vendor
  setTimeout(async () => {
    const { data: updatedLog } = await supabase
      .from('dispatch_log')
      .select('response')
      .eq('id', log.id)
      .single()

    if (!updatedLog.response) {
      // Vendor did not respond — mark as timeout
      await supabase
        .from('dispatch_log')
        .update({ response: 'timeout', responded_at: new Date().toISOString() })
        .eq('id', log.id)

      if (remainingVendors.length > 0) {
        // Try the next nearest vendor
        await dispatchToVendor(request, remainingVendors[0], remainingVendors.slice(1))
      } else {
        // No more vendors — update request to show buyer a list
        await supabase
          .from('service_requests')
          .update({ status: 'no_response' })
          .eq('id', request.id)
      }
    }
  }, DISPATCH_TIMEOUT_MS)
}

export async function vendorResponds(dispatchLogId, vendorId, response) {
  const { data: log } = await supabase
    .from('dispatch_log')
    .select('*, service_requests(*)')
    .eq('id', dispatchLogId)
    .eq('vendor_id', vendorId)
    .single()

  if (!log) throw new Error('Dispatch log not found')
  if (log.response && log.response !== 'timeout') throw new Error('Already responded')

  const accepted = response === 'yes' || response === 'accepted'

  await supabase
    .from('dispatch_log')
    .update({ response: accepted ? 'accepted' : 'declined', responded_at: new Date().toISOString() })
    .eq('id', dispatchLogId)

  if (accepted) {
    // Guard: don't let two vendors both win the same request
    const { data: req } = await supabase
      .from('service_requests')
      .select('id, status, buyer_id, matched_vendor_id')
      .eq('id', log.request_id)
      .single()

    if (req?.matched_vendor_id && req.matched_vendor_id !== vendorId) {
      throw new Error('Already responded') // another vendor already took it
    }

    await supabase
      .from('service_requests')
      .update({ status: 'matched', matched_vendor_id: vendorId })
      .eq('id', log.request_id)

    // Create the job record (idempotent — one job per request)
    const { data: existingJob } = await supabase
      .from('jobs')
      .select('id')
      .eq('request_id', log.request_id)
      .maybeSingle()

    if (!existingJob) {
      await supabase.from('jobs').insert({
        request_id: log.request_id,
        vendor_id: vendorId,
        buyer_id: log.service_requests?.buyer_id,
        status: 'confirmed'
      })
    }
  }

  return log
}

export async function getAvailableVendorsForBuyer(location, serviceType) {
  return await getNearbyVendors(location, serviceType, MAX_SEARCH_RADIUS_KM)
}

// Buyer-picks-vendor flow: list nearby available vendors directly from coordinates.
export async function getNearbyVendorsByCoords(lat, lng, serviceType, radiusKm = MAX_SEARCH_RADIUS_KM) {
  const { data, error } = await supabase.rpc('vendors_near_location', {
    lat, lng, service: serviceType, radius_km: radiusKm
  })
  if (error) throw error
  return data || []
}

// Create the match + job when a buyer selects a specific vendor (no accept/reject step).
export async function selectVendorForRequest(requestId, vendorId, buyerId) {
  await supabase
    .from('service_requests')
    .update({ status: 'matched', matched_vendor_id: vendorId })
    .eq('id', requestId)

  const { data: existingJob } = await supabase
    .from('jobs')
    .select('id')
    .eq('request_id', requestId)
    .maybeSingle()

  if (!existingJob) {
    await supabase.from('jobs').insert({
      request_id: requestId,
      vendor_id: vendorId,
      buyer_id: buyerId,
      status: 'confirmed'
    })
  }
}
