import { supabase } from '../db/supabase.js'
import { findAndDispatch, vendorResponds, getAvailableVendorsForBuyer } from '../services/matching.js'
import { notifyBuyerVendorAccepted, notifyBuyerNoVendors } from '../services/notification.js'
import { handleRating } from './rating.js'
import { isAdmin, handleAdminCommand } from './admin.js'

// Per-phone session state
const sessions = new Map()

// ─── Service categories with their keys ───────────────────────────────────────
const CATEGORIES = [
  { id: 'home_repairs',    title: '🏠 Home & Repairs' },
  { id: 'cleaning',        title: '🧹 Cleaning & Domestic' },
  { id: 'fashion_beauty',  title: '💅 Fashion & Beauty' },
  { id: 'events',          title: '🎊 Events & Creative' },
  { id: 'tech',            title: '📱 Tech & Digital' },
  { id: 'education',       title: '📚 Education & Skills' },
  { id: 'logistics',       title: '🚛 Logistics & Transport' },
  { id: 'auto',            title: '🔧 Artisans & Auto' },
  { id: 'business',        title: '💼 Business & Finance' },
  { id: 'health',          title: '🏥 Health & Wellness' },
  { id: 'agriculture',     title: '🌾 Agriculture & Food' },
  { id: 'environmental',   title: '♻️ Environmental' },
]

const SERVICES_BY_CATEGORY = {
  home_repairs: [
    { id: 'plumber',            title: '🔧 Plumber' },
    { id: 'electrician',        title: '⚡ Electrician' },
    { id: 'painter',            title: '🖌️ Painter' },
    { id: 'carpenter',          title: '🪚 Carpenter' },
    { id: 'welder',             title: '🔩 Welder' },
    { id: 'ac_technician',      title: '❄️ AC Technician' },
    { id: 'generator_repair',   title: '🔋 Generator Repair' },
    { id: 'tiler',              title: '🪵 Tiler' },
    { id: 'roof_repair',        title: '🏚️ Roof Repair' },
    { id: 'borehole',           title: '💧 Borehole / Water' },
    { id: 'interior_design',    title: '🛋️ Interior Design' },
    { id: 'fumigation',         title: '🪲 Fumigation' },
    { id: 'pop_ceiling',        title: '🏠 POP Ceiling' },
    { id: 'solar_installation', title: '☀️ Solar Installation' },
    { id: 'dstv_installation',  title: '📡 DSTV Installation' },
    { id: 'security_door',      title: '🚪 Security Door' },
    { id: 'aluminum_fabricator',title: '🪟 Aluminium Fabricator' },
    { id: 'block_layer',        title: '🧱 Block Layer' },
    { id: 'iron_bender',        title: '⚙️ Iron Bender' },
    { id: 'floor_polish',       title: '✨ Floor Polishing' },
    { id: 'wallpaper',          title: '🎨 Wallpaper' },
    { id: 'inverter_repair',    title: '🔌 Inverter Repair' },
    { id: 'water_tank',         title: '🪣 Water Tank' },
  ],
  cleaning: [
    { id: 'cleaner',           title: '🧹 House / Office Cleaner' },
    { id: 'laundry',           title: '👕 Laundry / Dry Cleaning' },
    { id: 'cook',              title: '👨‍🍳 Home Cook' },
    { id: 'nanny',             title: '👶 Nanny / Babysitter' },
    { id: 'gateman',           title: '🏠 Gateman / Security' },
    { id: 'gardener',          title: '🌿 Gardener' },
    { id: 'appliance_repair',  title: '🔧 Appliance Repair' },
    { id: 'mattress_repair',   title: '🛏️ Mattress Repair' },
  ],
  fashion_beauty: [
    { id: 'tailor',       title: '🧵 Tailor / Fashion Designer' },
    { id: 'barber',       title: '✂️ Barber' },
    { id: 'hair_stylist', title: '💇 Hair Stylist / Braider' },
    { id: 'makeup_artist',title: '💄 Makeup Artist' },
    { id: 'nail_artist',  title: '💅 Nail Artist' },
    { id: 'shoe_repair',  title: '👟 Shoe Repair' },
    { id: 'shoe_maker',   title: '👠 Shoe Maker' },
    { id: 'bag_maker',    title: '👜 Bag Maker' },
    { id: 'tie_dye',      title: '🎨 Tie & Dye / Adire' },
    { id: 'embroidery',   title: '🪡 Embroidery' },
    { id: 'bead_maker',   title: '📿 Bead Maker' },
    { id: 'lash_tech',    title: '👁️ Lash Technician' },
    { id: 'waxing',       title: '✨ Waxing / Threading' },
  ],
  events: [
    { id: 'catering',           title: '🍽️ Caterer' },
    { id: 'event_decoration',   title: '🎊 Event Decorator' },
    { id: 'photographer',       title: '📸 Photographer' },
    { id: 'videographer',       title: '🎥 Videographer' },
    { id: 'mc_dj',              title: '🎙️ MC / DJ' },
    { id: 'event_planner',      title: '📋 Event Planner' },
    { id: 'printing',           title: '🖨️ Printing / Design' },
    { id: 'baker',              title: '🎂 Baker / Cakes' },
    { id: 'small_chops',        title: '🍢 Small Chops' },
    { id: 'canopy_rental',      title: '⛺ Canopy / Chair Rental' },
    { id: 'band',               title: '🎵 Band / Live Music' },
    { id: 'wedding_coordinator',title: '💍 Wedding Coordinator' },
    { id: 'balloon_decor',      title: '🎈 Balloon Decoration' },
    { id: 'aso_ebi',            title: '👘 Aso-Ebi Coordination' },
  ],
  tech: [
    { id: 'phone_repair',      title: '📱 Phone / Laptop Repair' },
    { id: 'cctv',              title: '📷 CCTV Installation' },
    { id: 'web_design',        title: '💻 Web Design' },
    { id: 'pos_agent',         title: '💳 POS / Banking Agent' },
    { id: 'graphics_design',   title: '🎨 Graphics Design' },
    { id: 'social_media_mgmt', title: '📲 Social Media Manager' },
    { id: 'data_recovery',     title: '💾 Data Recovery' },
    { id: 'network_install',   title: '📶 Network / WiFi Setup' },
    { id: 'typing_services',   title: '⌨️ Typing / Secretarial' },
    { id: 'cad_drawing',       title: '📐 CAD / Architectural Drawing' },
  ],
  education: [
    { id: 'lesson_teacher',    title: '📚 Lesson Teacher / Tutor' },
    { id: 'driving_instructor',title: '🚗 Driving Instructor' },
    { id: 'music_teacher',     title: '🎵 Music Teacher' },
  ],
  logistics: [
    { id: 'dispatch_rider', title: '🛵 Dispatch Rider' },
    { id: 'truck_driver',   title: '🚛 Truck / Van Driver' },
    { id: 'keke_driver',    title: '🛺 Keke / Tricycle' },
    { id: 'loading',        title: '📦 Loading / Moving Help' },
  ],
  auto: [
    { id: 'mechanic',       title: '🔧 Mechanic / Auto Repair' },
    { id: 'vulcanizer',     title: '🔄 Vulcanizer / Tyre Repair' },
    { id: 'auto_electrician',title: '⚡ Auto Electrician' },
    { id: 'panel_beater',   title: '🔨 Body / Panel Beater' },
    { id: 'car_wash',       title: '🚿 Car Wash' },
    { id: 'windscreen_repair',title:'🪟 Windscreen Repair' },
    { id: 'upholstery',     title: '🪑 Upholstery' },
  ],
  business: [
    { id: 'accountant',    title: '📊 Accountant / Bookkeeper' },
    { id: 'legal_doc',     title: '⚖️ Legal Document / Paralegal' },
    { id: 'real_estate_agent',title:'🏘️ Real Estate Agent' },
    { id: 'insurance_agent',title: '📋 Insurance Agent' },
    { id: 'travel_agent',  title: '✈️ Travel Agent / Visa' },
    { id: 'business_plan', title: '📝 Business Plan Writer' },
  ],
  health: [
    { id: 'nurse_caregiver',  title: '🏥 Nurse / Caregiver' },
    { id: 'physiotherapist',  title: '💪 Physiotherapist' },
    { id: 'gym_instructor',   title: '🏋️ Gym Instructor' },
    { id: 'massage_therapist',title: '💆 Massage Therapist' },
    { id: 'counselor',        title: '🧠 Counselor / Therapist' },
    { id: 'optician',         title: '👓 Optician' },
  ],
  agriculture: [
    { id: 'farmer',         title: '🌾 Farmer / Farm Labour' },
    { id: 'fish_seller',    title: '🐟 Fish / Meat Seller' },
    { id: 'food_vendor',    title: '🍱 Food Vendor / Canteen' },
    { id: 'poultry',        title: '🐔 Poultry / Egg Seller' },
    { id: 'snail_farming',  title: '🐌 Snail / Produce' },
    { id: 'grinding_machine',title:'⚙️ Grinding / Milling' },
    { id: 'suya_vendor',    title: '🍖 Suya / Roasted Meat' },
    { id: 'shawarma_vendor',title: '🌯 Shawarma / Fast Food' },
  ],
  environmental: [
    { id: 'waste_collection',  title: '🗑️ Waste Collection' },
    { id: 'sewage_emptying',   title: '🚽 Septic Tank Emptying' },
  ],
}

// ─── Main message handler ──────────────────────────────────────────────────────
export async function handleIncomingMessage(jid, msg, sock) {
  const phone = jid.replace('@s.whatsapp.net', '').replace('@g.us', '')

  // Extract text from different message types
  const text = msg.message?.conversation
    || msg.message?.extendedTextMessage?.text
    || msg.message?.buttonsResponseMessage?.selectedButtonId
    || msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId
    || ''

  const lower = text.trim().toLowerCase()
  const session = sessions.get(phone) || { step: 'idle' }

  // ── Admin commands
  if (isAdmin(phone)) {
    const handled = await handleAdminCommand(phone, text.trim(), jid, sock)
    if (handled) return
  }

  // ── Rating button response (rate_5_<jobId>)
  if (text.trim().match(/^rate_\d_[a-f0-9-]{36}$/)) {
    await handleRating(phone, text.trim(), sock)
    return
  }

  // ── Vendor YES/NO response (format: YES <logId> or NO <logId>)
  const vendorMatch = text.trim().match(/^(yes|no)\s+([a-f0-9-]{36})$/i)
  if (vendorMatch) {
    await handleVendorResponse(phone, vendorMatch[1].toLowerCase(), vendorMatch[2], jid, sock)
    return
  }

  // ── Vendor job updates
  if (lower.startsWith('arrived ') || lower.startsWith('done ')) {
    await handleJobUpdate(phone, lower, jid, sock)
    return
  }

  switch (session.step) {
    case 'idle':
      await handleIdle(phone, lower, jid, sock, session)
      break
    case 'awaiting_custom_service':
      await handleCustomService(phone, text.trim(), jid, sock, session)
      break
    case 'selecting_category':
      await handleCategorySelect(phone, text.trim(), jid, sock, session)
      break
    case 'selecting_service':
      await handleServiceSelect(phone, text.trim(), jid, sock, session)
      break
    case 'awaiting_location':
      await handleLocationInput(phone, msg, text.trim(), jid, sock, session)
      break
    case 'awaiting_description':
      await handleDescription(phone, text.trim(), jid, sock, session)
      break
    case 'picking_from_list':
      await handlePickFromList(phone, text.trim(), jid, sock, session)
      break
    default:
      sessions.set(phone, { step: 'idle' })
      await handleIdle(phone, lower, jid, sock, { step: 'idle' })
  }
}

// ─── CUSTOM SERVICE ───────────────────────────────────────────────────────────
async function handleCustomService(phone, text, jid, sock, session) {
  if (!text || text.length < 3) {
    await sock.sendMessage(jid, { text: `Please type what service you need (at least 3 characters).` })
    return
  }
  const serviceType = 'other'
  const serviceLabel = text

  sessions.set(phone, { step: 'awaiting_location', data: { serviceType, serviceLabel } })
  await sock.sendMessage(jid, {
    text: `Got it — you need: *${serviceLabel}* 👍\n\n📍 Please share your location so we can find the nearest vendor.\n\nTap 📎 → *Location* → share your pin, or type your area.`
  })
}

// ─── IDLE / WELCOME ────────────────────────────────────────────────────────────
async function handleIdle(phone, text, jid, sock, session) {
  const isGreeting = ['hi','hello','hey','start','menu','help','0'].includes(text)
  const wantsService = ['1','find','need','looking','i need','i want'].some(k => text.includes(k))
  const wantsRegister = ['2','register','vendor','join','list me'].some(k => text.includes(k))

  if (isGreeting || (!wantsService && !wantsRegister)) {
    await sendButtons(sock, jid,
      '👋 Welcome to *LocalConnect*!\n\nFind trusted local service providers in your area — fast and verified.\n\nWhat would you like to do?',
      [
        { id: '1', text: '🔍 Find a Service' },
        { id: '2', text: '📋 Register as Vendor' },
        { id: '3', text: '❓ Help / About' },
      ]
    )
    sessions.set(phone, { step: 'idle' })
    return
  }

  if (wantsService || text === '1') {
    await showCategoryList(sock, jid)
    sessions.set(phone, { step: 'selecting_category', data: {} })
    return
  }

  if (wantsRegister || text === '2') {
    await sock.sendMessage(jid, {
      text: `To register as a vendor, fill in this short form — takes 3 minutes:\n\n👉 *https://localconnect.ng/register*\n\nYou will need:\n• Your passport photo\n• A short 30-second video introduction\n• Your service area / town\n\nOnce submitted, we review and activate your profile within *24 hours*. You will be notified on WhatsApp. ✅`
    })
    return
  }

  if (text === '3' || text.includes('help') || text.includes('about')) {
    await sock.sendMessage(jid, {
      text: `*About LocalConnect* 🔗\n\nWe connect people who need local services with verified nearby vendors.\n\n*How it works:*\n1. Tell us what you need\n2. Share your location\n3. We find the nearest available vendor\n4. Pay a small connection fee (₦500)\n5. Get the vendor's contact directly\n\n*Services:* Home repairs, cleaning, events, fashion, tech, transport, health, food & more.\n\n*Safety:* All vendors are registered with photo, video ID, and phone verification.\n\nType *MENU* anytime to restart.`
    })
    return
  }
}

// ─── CATEGORY SELECTION ────────────────────────────────────────────────────────
async function showCategoryList(sock, jid) {
  const sections = [{
    title: 'Pick a category',
    rows: CATEGORIES.map(c => ({ title: c.title, rowId: c.id }))
  }]

  await sock.sendMessage(jid, {
    listMessage: {
      title: '🔍 What service do you need?',
      text: 'Select the category that best matches what you are looking for.',
      footerText: 'LocalConnect — Connecting you to trusted vendors',
      buttonText: 'View Categories',
      sections
    }
  })
}

async function handleCategorySelect(phone, rowId, jid, sock, session) {
  const category = CATEGORIES.find(c => c.id === rowId)
  if (!category) {
    await showCategoryList(sock, jid)
    return
  }

  const services = SERVICES_BY_CATEGORY[rowId] || []
  // WhatsApp list rows max 10 per section — split into chunks
  const chunks = []
  for (let i = 0; i < services.length; i += 10) chunks.push(services.slice(i, i + 10))

  const sections = chunks.map((chunk, i) => ({
    title: i === 0 ? category.title : `${category.title} (cont.)`,
    rows: chunk.map(s => ({ title: s.title, rowId: s.id }))
  }))

  // Add "Other" row at the end
  sections[sections.length - 1].rows.push({ title: '➕ Other / Not listed', rowId: 'other' })

  await sock.sendMessage(jid, {
    listMessage: {
      title: `${category.title}`,
      text: 'Select the specific service you need:',
      footerText: 'LocalConnect',
      buttonText: 'View Services',
      sections
    }
  })

  sessions.set(phone, { step: 'selecting_service', data: { category: rowId } })
}

// ─── SERVICE SELECTION ─────────────────────────────────────────────────────────
async function handleServiceSelect(phone, rowId, jid, sock, session) {
  let serviceType = rowId
  let serviceLabel = rowId

  if (rowId === 'other') {
    await sock.sendMessage(jid, {
      text: `No problem! Please type exactly what service you need (e.g. *Sign Writing*, *Soap Making*, *Fashion Photography*) and we will search for it.`
    })
    sessions.set(phone, { ...session, step: 'awaiting_custom_service' })
    return
  }

  // Find label from our lists
  for (const services of Object.values(SERVICES_BY_CATEGORY)) {
    const found = services.find(s => s.id === rowId)
    if (found) { serviceLabel = found.title; break }
  }

  sessions.set(phone, { step: 'awaiting_location', data: { serviceType, serviceLabel } })

  await sock.sendMessage(jid, {
    text: `Got it — you need a *${serviceLabel}* 👍\n\n📍 Please share your *location* so we can find the nearest vendor.\n\nTap the attachment icon 📎 → *Location* → Share your current location pin.\n\nOr type your street address / area if you prefer.`
  })
}

// ─── LOCATION INPUT ────────────────────────────────────────────────────────────
async function handleLocationInput(phone, msg, text, jid, sock, session) {
  let latitude = null
  let longitude = null
  let locationText = text

  // Check if they shared a location pin
  if (msg.message?.locationMessage) {
    latitude = msg.message.locationMessage.degreesLatitude
    longitude = msg.message.locationMessage.degreesLongitude
    locationText = msg.message.locationMessage.name || `${latitude}, ${longitude}`
  }

  sessions.set(phone, {
    ...session,
    step: 'awaiting_description',
    data: { ...session.data, latitude, longitude, locationText }
  })

  await sock.sendMessage(jid, {
    text: `📍 Location received — *${locationText}*\n\nAny extra details about the job? (Optional)\n\nFor example: _"leaking pipe under kitchen sink"_ or _"full house cleaning, 3 bedrooms"_\n\nOr reply *SKIP* to continue.`
  })
}

// ─── DESCRIPTION ──────────────────────────────────────────────────────────────
async function handleDescription(phone, text, jid, sock, session) {
  const description = text.toLowerCase() === 'skip' ? null : text
  const { serviceType, serviceLabel, latitude, longitude, locationText } = session.data

  await sock.sendMessage(jid, {
    text: `✅ Searching for a *${serviceLabel}* near *${locationText}*...\n\nWe are contacting available vendors now. You'll hear back in a few minutes. ⏳`
  })

  const buyer = await getOrCreateBuyer(phone)

  const locationPoint = (latitude && longitude)
    ? `POINT(${longitude} ${latitude})`
    : 'POINT(7.4898 5.0220)' // default Umuahia coords if no GPS

  const { data: request } = await supabase
    .from('service_requests')
    .insert({
      buyer_id: buyer.id,
      service_type: serviceType,
      description,
      location_address: locationText,
      location: locationPoint,
      status: 'pending'
    })
    .select()
    .single()

  sessions.set(phone, { step: 'idle' })

  const result = await findAndDispatch(request.id)

  if (result.status === 'no_vendors') {
    await sock.sendMessage(jid, {
      text: `😔 No *${serviceLabel}* vendors are available in your area right now.\n\nPlease try again later or type *MENU* to search for a different service.`
    })
  }
}

// ─── VENDOR RESPONSE ──────────────────────────────────────────────────────────
async function handleVendorResponse(phone, response, dispatchLogId, jid, sock) {
  try {
    const log = await vendorResponds(dispatchLogId, phone, response)

    if (response === 'yes') {
      await sock.sendMessage(jid, {
        text: `✅ *Job accepted!*\n\nThe buyer has been notified. They will pay a small connection fee and then receive your contact directly.\n\nPlease wait — they should reach out to you soon.\n\nWhen you get to the job location, send:\n*ARRIVED ${log.request_id}*\n\nWhen done, send:\n*DONE ${log.request_id}*`
      })

      const { data: request } = await supabase
        .from('service_requests')
        .select('*, buyers(*)')
        .eq('id', log.request_id)
        .single()

      const { data: vendor } = await supabase
        .from('vendors')
        .select('*')
        .eq('phone', phone)
        .single()

      if (request && vendor) {
        await notifyBuyerVendorAccepted(request.buyers, vendor, log.request_id)
      }
    } else {
      await sock.sendMessage(jid, {
        text: `Okay, no problem. You have declined this job. We will find another vendor for the client.\n\nYou will be notified of the next available job near you. 🙏`
      })
    }
  } catch {
    await sock.sendMessage(jid, {
      text: `Something went wrong processing your response. Please try again or type *MENU* for help.`
    })
  }
}

// ─── JOB UPDATES ──────────────────────────────────────────────────────────────
async function handleJobUpdate(phone, text, jid, sock) {
  const parts = text.split(' ')
  const action = parts[0]
  const jobId = parts[1]

  if (!jobId) {
    await sock.sendMessage(jid, { text: `Please include the job ID.\n\nFormat:\n*ARRIVED <jobId>*\nor\n*DONE <jobId>*` })
    return
  }

  if (action === 'arrived') {
    await supabase
      .from('jobs')
      .update({ status: 'vendor_arrived', vendor_arrived_at: new Date().toISOString() })
      .eq('id', jobId)
    await sock.sendMessage(jid, { text: `✅ Marked as arrived. Good luck with the job! 💪` })
  }

  if (action === 'done') {
    await supabase
      .from('jobs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', jobId)
    await sock.sendMessage(jid, {
      text: `🎉 Job marked as completed!\n\nThe buyer will now be asked to rate their experience. Thank you for using LocalConnect! 🙏\n\nYour earnings will reflect your growing rating on the platform.`
    })
  }
}

// ─── PICK FROM VENDOR LIST ────────────────────────────────────────────────────
async function handlePickFromList(phone, text, jid, sock, session) {
  const index = parseInt(text) - 1
  const vendorList = session.data?.vendorList || []

  if (isNaN(index) || !vendorList[index]) {
    await sock.sendMessage(jid, { text: `Please reply with a number (1-${vendorList.length}) to select a vendor.` })
    return
  }

  const vendor = vendorList[index]
  const buyer = await getOrCreateBuyer(phone)
  await notifyBuyerVendorAccepted(buyer, vendor, session.data.requestId)
  sessions.set(phone, { step: 'idle' })
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────
async function getOrCreateBuyer(phone) {
  const { data: existing } = await supabase
    .from('buyers')
    .select('*')
    .eq('phone', phone)
    .single()

  if (existing) return existing

  const { data } = await supabase
    .from('buyers')
    .insert({ phone, phone_verified: true })
    .select()
    .single()

  return data
}

async function sendButtons(sock, jid, text, buttons) {
  // WhatsApp supports max 3 buttons
  await sock.sendMessage(jid, {
    text,
    buttons: buttons.slice(0, 3).map(b => ({
      buttonId: b.id,
      buttonText: { displayText: b.text },
      type: 1
    })),
    headerType: 1
  })
}
