import { supabase } from '../db/supabase.js'
import { sendMessage, sendButtons, sendList } from './whatsapp.js'
import { findAndDispatch, vendorResponds } from '../services/matching.js'
import { notifyBuyerVendorAccepted } from '../services/notification.js'
import { handleRating } from './rating.js'
import { isAdmin, handleAdminCommand } from './admin.js'

const sessions = new Map()

const CATEGORIES = [
  { id: 'home_repairs',   title: 'Home & Repairs' },
  { id: 'cleaning',       title: 'Cleaning & Domestic' },
  { id: 'fashion_beauty', title: 'Fashion & Beauty' },
  { id: 'events',         title: 'Events & Creative' },
  { id: 'tech',           title: 'Tech & Digital' },
  { id: 'education',      title: 'Education & Skills' },
  { id: 'logistics',      title: 'Logistics & Transport' },
  { id: 'auto',           title: 'Artisans & Auto' },
  { id: 'business',       title: 'Business & Finance' },
  { id: 'health',         title: 'Health & Wellness' },
]

// Max 10 rows per list message — agriculture & environmental merged into "More"
const SERVICES_BY_CATEGORY = {
  home_repairs: [
    { id: 'plumber',             title: 'Plumber' },
    { id: 'electrician',         title: 'Electrician' },
    { id: 'painter',             title: 'Painter' },
    { id: 'carpenter',           title: 'Carpenter' },
    { id: 'welder',              title: 'Welder' },
    { id: 'ac_technician',       title: 'AC Technician' },
    { id: 'generator_repair',    title: 'Generator Repair' },
    { id: 'tiler',               title: 'Tiler' },
    { id: 'roof_repair',         title: 'Roof Repair' },
    { id: 'borehole',            title: 'Borehole / Water' },
    { id: 'interior_design',     title: 'Interior Design' },
    { id: 'fumigation',          title: 'Fumigation' },
    { id: 'pop_ceiling',         title: 'POP Ceiling' },
    { id: 'solar_installation',  title: 'Solar Installation' },
    { id: 'dstv_installation',   title: 'DSTV Installation' },
    { id: 'security_door',       title: 'Security Door' },
    { id: 'aluminum_fabricator', title: 'Aluminium Fabricator' },
    { id: 'block_layer',         title: 'Block Layer' },
    { id: 'iron_bender',         title: 'Iron Bender' },
    { id: 'floor_polish',        title: 'Floor Polishing' },
    { id: 'wallpaper',           title: 'Wallpaper' },
    { id: 'inverter_repair',     title: 'Inverter Repair' },
    { id: 'water_tank',          title: 'Water Tank' },
  ],
  cleaning: [
    { id: 'cleaner',          title: 'House / Office Cleaner' },
    { id: 'laundry',          title: 'Laundry / Dry Cleaning' },
    { id: 'cook',             title: 'Home Cook' },
    { id: 'nanny',            title: 'Nanny / Babysitter' },
    { id: 'gateman',          title: 'Gateman / Security' },
    { id: 'gardener',         title: 'Gardener' },
    { id: 'appliance_repair', title: 'Appliance Repair' },
    { id: 'mattress_repair',  title: 'Mattress Repair' },
  ],
  fashion_beauty: [
    { id: 'tailor',       title: 'Tailor / Designer' },
    { id: 'barber',       title: 'Barber' },
    { id: 'hair_stylist', title: 'Hair Stylist / Braider' },
    { id: 'makeup_artist',title: 'Makeup Artist' },
    { id: 'nail_artist',  title: 'Nail Artist' },
    { id: 'shoe_repair',  title: 'Shoe Repair' },
    { id: 'shoe_maker',   title: 'Shoe Maker' },
    { id: 'bag_maker',    title: 'Bag Maker' },
    { id: 'tie_dye',      title: 'Tie & Dye / Adire' },
    { id: 'embroidery',   title: 'Embroidery' },
    { id: 'bead_maker',   title: 'Bead Maker' },
    { id: 'lash_tech',    title: 'Lash Technician' },
    { id: 'waxing',       title: 'Waxing / Threading' },
  ],
  events: [
    { id: 'catering',           title: 'Caterer' },
    { id: 'event_decoration',   title: 'Event Decorator' },
    { id: 'photographer',       title: 'Photographer' },
    { id: 'videographer',       title: 'Videographer' },
    { id: 'mc_dj',              title: 'MC / DJ' },
    { id: 'event_planner',      title: 'Event Planner' },
    { id: 'printing',           title: 'Printing / Design' },
    { id: 'baker',              title: 'Baker / Cakes' },
    { id: 'small_chops',        title: 'Small Chops' },
    { id: 'canopy_rental',      title: 'Canopy / Chair Rental' },
    { id: 'band',               title: 'Band / Live Music' },
    { id: 'wedding_coordinator',title: 'Wedding Coordinator' },
    { id: 'balloon_decor',      title: 'Balloon Decoration' },
    { id: 'aso_ebi',            title: 'Aso-Ebi Coordination' },
  ],
  tech: [
    { id: 'phone_repair',      title: 'Phone / Laptop Repair' },
    { id: 'cctv',              title: 'CCTV Installation' },
    { id: 'web_design',        title: 'Web Design' },
    { id: 'pos_agent',         title: 'POS / Banking Agent' },
    { id: 'graphics_design',   title: 'Graphics Design' },
    { id: 'social_media_mgmt', title: 'Social Media Manager' },
    { id: 'data_recovery',     title: 'Data Recovery' },
    { id: 'network_install',   title: 'Network / WiFi Setup' },
    { id: 'typing_services',   title: 'Typing / Secretarial' },
    { id: 'cad_drawing',       title: 'CAD / Drawing' },
  ],
  education: [
    { id: 'lesson_teacher',     title: 'Lesson Teacher / Tutor' },
    { id: 'driving_instructor', title: 'Driving Instructor' },
    { id: 'music_teacher',      title: 'Music Teacher' },
  ],
  logistics: [
    { id: 'dispatch_rider', title: 'Dispatch Rider' },
    { id: 'truck_driver',   title: 'Truck / Van Driver' },
    { id: 'keke_driver',    title: 'Keke / Tricycle' },
    { id: 'loading',        title: 'Loading / Moving Help' },
  ],
  auto: [
    { id: 'mechanic',         title: 'Mechanic / Auto Repair' },
    { id: 'vulcanizer',       title: 'Vulcanizer / Tyre' },
    { id: 'auto_electrician', title: 'Auto Electrician' },
    { id: 'panel_beater',     title: 'Body / Panel Beater' },
    { id: 'car_wash',         title: 'Car Wash' },
    { id: 'windscreen_repair',title: 'Windscreen Repair' },
    { id: 'upholstery',       title: 'Upholstery' },
  ],
  business: [
    { id: 'accountant',       title: 'Accountant / Bookkeeper' },
    { id: 'legal_doc',        title: 'Legal Document' },
    { id: 'real_estate_agent',title: 'Real Estate Agent' },
    { id: 'insurance_agent',  title: 'Insurance Agent' },
    { id: 'travel_agent',     title: 'Travel Agent / Visa' },
    { id: 'business_plan',    title: 'Business Plan Writer' },
  ],
  health: [
    { id: 'nurse_caregiver',   title: 'Nurse / Caregiver' },
    { id: 'physiotherapist',   title: 'Physiotherapist' },
    { id: 'gym_instructor',    title: 'Gym Instructor' },
    { id: 'massage_therapist', title: 'Massage Therapist' },
    { id: 'counselor',         title: 'Counselor / Therapist' },
    { id: 'optician',          title: 'Optician' },
  ],
  more: [
    { id: 'farmer',          title: 'Farmer / Farm Labour' },
    { id: 'fish_seller',     title: 'Fish / Meat Seller' },
    { id: 'food_vendor',     title: 'Food Vendor / Canteen' },
    { id: 'poultry',         title: 'Poultry / Egg Seller' },
    { id: 'suya_vendor',     title: 'Suya / Roasted Meat' },
    { id: 'shawarma_vendor', title: 'Shawarma / Fast Food' },
    { id: 'waste_collection',title: 'Waste Collection' },
    { id: 'sewage_emptying', title: 'Septic Tank Emptying' },
    { id: 'grinding_machine',title: 'Grinding / Milling' },
    { id: 'snail_farming',   title: 'Snail / Produce' },
  ],
}

// ── MAIN ENTRY POINT ──────────────────────────────────────────────────────────
export async function handleIncomingMessage(phone, msg) {
  // Extract text from Meta message types
  let text = ''
  if (msg.type === 'text') {
    text = msg.text?.body || ''
  } else if (msg.type === 'interactive') {
    if (msg.interactive?.type === 'button_reply') {
      text = msg.interactive.button_reply?.id || ''
    } else if (msg.interactive?.type === 'list_reply') {
      text = msg.interactive.list_reply?.id || ''
    }
  }

  const lower = text.trim().toLowerCase()
  const session = sessions.get(phone) || { step: 'idle' }

  // Admin commands
  if (isAdmin(phone)) {
    const handled = await handleAdminCommand(phone, text.trim())
    if (handled) return
  }

  // Rating button response
  if (text.trim().match(/^rate_\d_[a-f0-9-]{36}$/)) {
    await handleRating(phone, text.trim())
    return
  }

  // Vendor YES/NO response
  const vendorMatch = text.trim().match(/^(yes|no)\s+([a-f0-9-]{36})$/i)
  if (vendorMatch) {
    await handleVendorResponse(phone, vendorMatch[1].toLowerCase(), vendorMatch[2])
    return
  }

  // Vendor job updates
  if (lower.startsWith('arrived ') || lower.startsWith('done ')) {
    await handleJobUpdate(phone, lower)
    return
  }

  switch (session.step) {
    case 'idle':
      await handleIdle(phone, lower, session)
      break
    case 'awaiting_custom_service':
      await handleCustomService(phone, text.trim(), session)
      break
    case 'selecting_category':
      await handleCategorySelect(phone, text.trim(), session)
      break
    case 'selecting_service':
      await handleServiceSelect(phone, text.trim(), session)
      break
    case 'awaiting_location':
      await handleLocationInput(phone, msg, text.trim(), session)
      break
    case 'awaiting_description':
      await handleDescription(phone, text.trim(), session)
      break
    default:
      sessions.set(phone, { step: 'idle' })
      await handleIdle(phone, lower, { step: 'idle' })
  }
}

// ── IDLE / WELCOME ─────────────────────────────────────────────────────────────
async function handleIdle(phone, text, session) {
  const isGreeting = ['hi','hello','hey','start','menu','help','0'].includes(text)
  const wantsService  = ['1','find','need','looking'].some(k => text.includes(k))
  const wantsRegister = ['2','register','vendor','join'].some(k => text.includes(k))

  if (isGreeting || (!wantsService && !wantsRegister)) {
    await sendButtons(phone,
      'Welcome to *LocalConnect*!\n\nFind trusted local service providers near you — fast and verified.\n\nWhat would you like to do?',
      [
        { id: 'find_service',  title: 'Find a Service' },
        { id: 'be_a_vendor',   title: 'Register as Vendor' },
        { id: 'help_info',     title: 'Help / About' },
      ]
    )
    sessions.set(phone, { step: 'idle' })
    return
  }

  if (wantsService || text === 'find_service') {
    await showCategoryList(phone)
    sessions.set(phone, { step: 'selecting_category', data: {} })
    return
  }

  if (wantsRegister || text === 'be_a_vendor') {
    await sendMessage(phone,
      `To register as a vendor, fill in this short form — takes 3 minutes:\n\n👉 https://localconnect-registration.onrender.com\n\nYou will need:\n• Your passport photo\n• A short 30-second video introduction\n• Your service area / town\n\nOnce submitted, we review and activate your profile within *24 hours*. You will be notified on WhatsApp.`)
    return
  }

  if (text === 'help_info' || text.includes('help') || text.includes('about')) {
    await sendMessage(phone,
      `*About LocalConnect*\n\nWe connect people who need local services with verified nearby vendors.\n\n*How it works:*\n1. Tell us what you need\n2. Share your location\n3. We find the nearest available vendor\n4. Pay a small connection fee (₦${process.env.CONNECTION_FEE_NAIRA || 500})\n5. Get the vendor's contact directly\n\n*Services:* Home repairs, cleaning, events, fashion, tech, transport, health, food & more.\n\n*Safety:* All vendors are registered with photo, video ID and phone verification.\n\nType *MENU* anytime to restart.`)
    return
  }
}

// ── CATEGORY LIST ─────────────────────────────────────────────────────────────
async function showCategoryList(phone) {
  await sendList(
    phone,
    'What service do you need? Select the category that best matches.',
    'View Categories',
    [
      {
        title: 'General Services',
        rows: CATEGORIES.slice(0, 5).map(c => ({ id: c.id, title: c.title }))
      },
      {
        title: 'More Services',
        rows: [
          ...CATEGORIES.slice(5).map(c => ({ id: c.id, title: c.title })),
          { id: 'more', title: 'Food, Farming & More' }
        ]
      }
    ]
  )
}

async function handleCategorySelect(phone, rowId, session) {
  const allServices = SERVICES_BY_CATEGORY[rowId]
  const category = CATEGORIES.find(c => c.id === rowId) || { title: 'Services' }

  if (!allServices) {
    await showCategoryList(phone)
    return
  }

  // Split services into chunks of 9 + "Other" in last chunk
  const chunks = []
  for (let i = 0; i < allServices.length; i += 9) chunks.push(allServices.slice(i, i + 9))

  const sections = chunks.map((chunk, i) => ({
    title: i === 0 ? category.title : `${category.title} (cont.)`,
    rows: chunk.map(s => ({ id: s.id, title: s.title }))
  }))
  // Add Other to the last section
  sections[sections.length - 1].rows.push({ id: 'other', title: 'Other / Not listed' })

  await sendList(
    phone,
    `Select the specific service you need under *${category.title}*:`,
    'View Services',
    sections
  )

  sessions.set(phone, { step: 'selecting_service', data: { category: rowId } })
}

// ── SERVICE SELECTION ──────────────────────────────────────────────────────────
async function handleServiceSelect(phone, rowId, session) {
  if (rowId === 'other') {
    await sendMessage(phone,
      `No problem! Please type exactly what service you need (e.g. *Sign Writing*, *Soap Making*, *Fashion Photography*) and we will search for it.`)
    sessions.set(phone, { ...session, step: 'awaiting_custom_service' })
    return
  }

  let serviceLabel = rowId
  for (const services of Object.values(SERVICES_BY_CATEGORY)) {
    const found = services.find(s => s.id === rowId)
    if (found) { serviceLabel = found.title; break }
  }

  sessions.set(phone, { step: 'awaiting_location', data: { serviceType: rowId, serviceLabel } })

  await sendMessage(phone,
    `Got it — you need a *${serviceLabel}*\n\n📍 Please share your *location* so we can find the nearest vendor.\n\nTap the attachment icon (📎) → *Location* → Share your current location pin.\n\nOr type your street address / area if you prefer.`)
}

// ── CUSTOM SERVICE ─────────────────────────────────────────────────────────────
async function handleCustomService(phone, text, session) {
  if (!text || text.length < 3) {
    await sendMessage(phone, `Please type what service you need (at least 3 characters).`)
    return
  }
  sessions.set(phone, { step: 'awaiting_location', data: { serviceType: 'other', serviceLabel: text } })
  await sendMessage(phone,
    `Got it — you need: *${text}*\n\n📍 Please share your location so we can find the nearest vendor.\n\nTap the attachment icon (📎) → *Location* → share your pin, or type your area.`)
}

// ── LOCATION ──────────────────────────────────────────────────────────────────
async function handleLocationInput(phone, msg, text, session) {
  let latitude = null
  let longitude = null
  let locationText = text

  if (msg.type === 'location') {
    latitude    = msg.location?.latitude
    longitude   = msg.location?.longitude
    locationText = msg.location?.name || `${latitude}, ${longitude}`
  }

  sessions.set(phone, {
    ...session,
    step: 'awaiting_description',
    data: { ...session.data, latitude, longitude, locationText }
  })

  await sendMessage(phone,
    `📍 Location received — *${locationText}*\n\nAny extra details about the job? (Optional)\n\nFor example: _"leaking pipe under kitchen sink"_ or _"full house cleaning, 3 bedrooms"_\n\nOr reply *SKIP* to continue.`)
}

// ── DESCRIPTION ───────────────────────────────────────────────────────────────
async function handleDescription(phone, text, session) {
  const description = text.toLowerCase() === 'skip' ? null : text
  const { serviceType, serviceLabel, latitude, longitude, locationText } = session.data

  await sendMessage(phone,
    `Searching for a *${serviceLabel}* near *${locationText}*...\n\nWe are contacting available vendors now. You will hear back in a few minutes.`)

  const buyer = await getOrCreateBuyer(phone)

  const locationPoint = (latitude && longitude)
    ? `POINT(${longitude} ${latitude})`
    : 'POINT(7.4898 5.0220)' // fallback: Umuahia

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
  if (result?.status === 'no_vendors') {
    await sendMessage(phone,
      `No *${serviceLabel}* vendors are available in your area right now.\n\nPlease try again later or type *MENU* to search for a different service.`)
  }
}

// ── VENDOR RESPONSE ───────────────────────────────────────────────────────────
async function handleVendorResponse(phone, response, dispatchLogId) {
  try {
    const log = await vendorResponds(dispatchLogId, phone, response)

    if (response === 'yes') {
      await sendMessage(phone,
        `Job accepted!\n\nThe buyer has been notified. They will pay a small connection fee and then receive your contact directly.\n\nPlease wait — they should reach out to you soon.\n\nWhen you get to the job location, send:\n*ARRIVED ${log.request_id}*\n\nWhen done, send:\n*DONE ${log.request_id}*`)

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
      await sendMessage(phone,
        `Okay, no problem. You have declined this job. We will find another vendor for the client.\n\nYou will be notified of the next available job near you.`)
    }
  } catch {
    await sendMessage(phone,
      `Something went wrong processing your response. Please try again or type *MENU* for help.`)
  }
}

// ── JOB UPDATES ───────────────────────────────────────────────────────────────
async function handleJobUpdate(phone, text) {
  const parts  = text.split(' ')
  const action = parts[0]
  const jobId  = parts[1]

  if (!jobId) {
    await sendMessage(phone, `Please include the job ID.\n\nFormat:\n*ARRIVED <jobId>*\nor\n*DONE <jobId>*`)
    return
  }

  if (action === 'arrived') {
    await supabase
      .from('jobs')
      .update({ status: 'vendor_arrived', vendor_arrived_at: new Date().toISOString() })
      .eq('id', jobId)
    await sendMessage(phone, `Marked as arrived. Good luck with the job!`)
  }

  if (action === 'done') {
    await supabase
      .from('jobs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', jobId)
    await sendMessage(phone,
      `Job marked as completed!\n\nThe buyer will now be asked to rate their experience. Thank you for using LocalConnect!\n\nYour rating on the platform grows with every successful job.`)
  }
}

// ── HELPERS ───────────────────────────────────────────────────────────────────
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
