import crypto from 'crypto'
import { supabase } from '../db/supabase.js'
import { sendMessage, sendButtons, sendLocationRequest } from './whatsapp.js'

// How long a shared location stays "fresh" for matching. A driver who hasn't
// updated within this window is treated as gone and won't be shown to riders.
export const DRIVER_FRESH_MS = 45 * 60 * 1000
const SITE_URL = process.env.REGISTRATION_URL || 'https://www.joinlocalconnect.com'

// Look up an ACTIVE driver by phone. Returns null for non-drivers so the normal
// customer flow is never affected.
export async function getDriver(phone) {
  const { data } = await supabase
    .from('vendors')
    .select('id, full_name, is_driver, is_active, driver_status, vehicle_type, plate_number, driver_token')
    .eq('phone', phone)
    .eq('is_driver', true)
    .maybeSingle()
  return data || null
}

// Build (or lazily create) the driver's private auto-tracking link.
async function driverLink(driver) {
  let token = driver.driver_token
  if (!token) {
    token = crypto.randomBytes(24).toString('hex')
    await supabase.from('vendors').update({ driver_token: token }).eq('id', driver.id)
  }
  return `${SITE_URL}/driver.html?t=${token}`
}

function statusLine(driver) {
  const s = driver.driver_status
  if (s === 'online') return '🟢 You are currently *ONLINE* — visible to nearby customers.'
  if (s === 'busy') return '🟡 You are currently *ON A TRIP* — hidden from new requests until you finish (reply *DONE*).'
  return '🔴 You are currently *OFFLINE* — go online to start receiving requests.'
}

// Driver welcome shown when a driver opens the bot. Returns true if it handled
// the message (so the normal customer welcome is skipped). Drivers are still
// people — "Find a Service" lets them use the platform as a customer too.
export async function maybeDriverWelcome(phone, sessions) {
  const driver = await getDriver(phone)
  if (!driver || !driver.is_active) return false

  const goBtn = driver.driver_status === 'online'
    ? { id: 'drv_offline', title: '🔴 Go Offline' }
    : { id: 'drv_online', title: '🟢 Go Online' }

  await sendButtons(phone,
    `Hi *${(driver.full_name || '').split(' ')[0] || 'Driver'}*! 🚗\n\n${statusLine(driver)}\n\nWhat would you like to do?`,
    [
      goBtn,
      { id: 'find_service', title: 'Find a Service' },
      { id: 'help_info', title: 'Help / About' },
    ])
  sessions.set(phone, { step: 'idle', name: driver.full_name })
  return true
}

// Handle driver status commands (typed words OR the button ids). Returns true if
// it handled the message. Returns false for non-driver-commands so the normal
// flow continues untouched.
export async function handleDriverCommand(phone, text, session, sessions) {
  const raw = (text || '').trim().toLowerCase()
  const isButton = ['drv_online', 'drv_offline', 'drv_done', 'drv_link'].includes(raw)
  let t = raw
  if (raw === 'drv_online') t = 'online'
  else if (raw === 'drv_offline') t = 'offline'
  else if (raw === 'drv_done') t = 'done'
  else if (raw === 'drv_link') t = 'link'

  const isCmd = ['online', 'go online', 'offline', 'go offline', 'done', 'finish', 'driver', 'status', 'link', 'track', 'live', 'mylink'].includes(t)
  if (!isCmd) return false

  // A typed word like "done" must NOT hijack another flow (e.g. typing "done" to
  // finish a receipt). Only act on typed commands when the user is idle; button
  // taps (drv_*) are unambiguous and always allowed.
  const idleish = !session?.step || session.step === 'idle'
  if (!isButton && !idleish) return false

  const driver = await getDriver(phone)
  if (!driver) return false  // not a driver — let the normal flow handle it
  if (!driver.is_active) {
    await sendMessage(phone, `Your driver profile isn't active yet. We'll message you here the moment you're approved — then you can go online.`)
    return true
  }

  if (t === 'offline' || t === 'go offline') {
    await supabase.from('vendors').update({ driver_status: 'offline' }).eq('id', driver.id)
    await sendButtons(phone, `🔴 You are now *OFFLINE*. You won't receive any ride/delivery requests until you go online again.`,
      [{ id: 'drv_online', title: '🟢 Go Online' }])
    return true
  }

  if (t === 'done' || t === 'finish') {
    if (driver.driver_status !== 'busy') {
      await sendMessage(phone, `You don't have a trip in progress. ${statusLine(driver)}`)
      return true
    }
    await supabase.from('vendors')
      .update({ driver_status: 'online', driver_location_at: new Date().toISOString() })
      .eq('id', driver.id)
    await sendButtons(phone, `✅ Trip marked *done*. You are *ONLINE* again and can receive new requests.`,
      [{ id: 'drv_offline', title: '🔴 Go Offline' }])
    return true
  }

  if (t === 'status' || t === 'driver') {
    await sendButtons(phone, statusLine(driver),
      [driver.driver_status === 'online'
        ? { id: 'drv_offline', title: '🔴 Go Offline' }
        : { id: 'drv_online', title: '🟢 Go Online' }])
    return true
  }

  if (t === 'link' || t === 'track' || t === 'live' || t === 'mylink') {
    const link = await driverLink(driver)
    await sendMessage(phone,
      `📡 *Auto-Tracking (like Uber)*\n\nOpen this private link and keep it open while you drive. Your location then updates *automatically* — no need to keep sharing it:\n\n${link}\n\n⚠️ This link is *yours alone*. Do not share it. Reply *OFFLINE* anytime to stop.`)
    return true
  }

  // online / go online -> ask for a fresh location pin
  sessions.set(phone, { step: 'driver_going_online', driverId: driver.id, name: driver.full_name })
  await sendLocationRequest(phone,
    `To go *ONLINE*, share your *current location* so customers near you can find you.\n\nTap 📎 → Location → *Send your current location*.`)
  return true
}

// A driver shared their location while going online (step: driver_going_online).
export async function handleDriverGoOnlineLocation(phone, msg, session, sessions) {
  const loc = msg?.location
  if (!loc || loc.latitude == null || loc.longitude == null) {
    await sendMessage(phone, `Please share your location using 📎 → Location → *Send your current location* to go online.`)
    return
  }
  await supabase.from('vendors').update({
    driver_status: 'online',
    driver_location: `POINT(${loc.longitude} ${loc.latitude})`,
    driver_location_at: new Date().toISOString()
  }).eq('id', session.driverId)

  sessions.set(phone, { step: 'idle', name: session.name })
  await sendButtons(phone,
    `🟢 You are now *ONLINE* and visible to nearby customers!\n\n` +
    `📍 When you move, share your location again to update.\n` +
    `📡 Or tap *Auto-Track Link* for *automatic* Uber-style tracking (no need to keep sharing).\n\n` +
    `Reply *DONE* after a trip, or *OFFLINE* to stop.`,
    [{ id: 'drv_link', title: '📡 Auto-Track Link' }, { id: 'drv_offline', title: '🔴 Go Offline' }])
}
