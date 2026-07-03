import { supabase } from '../db/supabase.js'
import { sendMessage, sendButtons, sendList, sendLocationRequest } from './whatsapp.js'
import { vendorResponds, getNearbyVendorsByCoords, getNearbyDriversByCoords, isLiveDriverService, selectVendorForRequest } from '../services/matching.js'
import { notifyBuyerVendorAccepted, sendVendorContactToBuyer } from '../services/notification.js'
import { handleRating } from './rating.js'
import { isAdmin, handleAdminCommand } from './admin.js'
import { startReceiptFlow, handleReceiptCustomer, handleReceiptItems, handleReceiptDiscount, handleReceiptType } from './receipt.js'
import { mapServiceText, recordDemand } from './otherService.js'
import { handleDriverCommand, handleDriverGoOnlineLocation, maybeDriverWelcome } from './driver.js'
import { STATES, STATE_CENTERS, LGAS_BY_STATE, stateTitle } from '../data/nigeria.js'

const sessions = new Map()

// Set REGISTRATION_URL in the environment to your live vendor-registration site.
const SITE_URL = process.env.REGISTRATION_URL || 'https://www.joinlocalconnect.com'
const REG_URL = SITE_URL + '/register.html'

// Branded banner shown on the welcome message. Defaults to the logo hosted on
// the registration site; override with WELCOME_BANNER_URL for a wide banner.
const WELCOME_BANNER = process.env.WELCOME_BANNER_URL || `${SITE_URL}/logo.png`

// WhatsApp interactive lists allow a MAXIMUM of 10 rows total. We show 8 items
// per page and reserve the last 2 slots for "Back" and "Show more" rows.
const PAGE = 8
const MORE = '__more'
const BACK = '__back'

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
  { id: 'more',           title: 'Food, Farming & More' },
]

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

// ── LIVE CATALOG (single source of truth: the service_types table) ──────────────
// The bot, the registration form and the dashboard all use the same list. Shown
// in a curated order so the most in-demand groups (e.g. Food & Private Chef)
// appear first. Falls back to the built-in lists above only if the DB is down.
const CATEGORY_ORDER = [
  'Home & Repairs', 'Food & Catering', 'Cleaning & Domestic', 'Fashion & Beauty',
  'Events & Creative', 'Tech & Digital', 'Artisans & Auto', 'Logistics & Transport',
  'Health & Wellness', 'Education & Skills', 'Retail & Trading', 'Property & Fairly Used',
  'Business & Finance', 'Personal & Lifestyle', 'Agriculture & Farming', 'Environmental'
]
let _catalog = null
let _catalogAt = 0
const CATALOG_TTL = 5 * 60 * 1000

export async function getCatalog() {
  if (_catalog && Date.now() - _catalogAt < CATALOG_TTL) return _catalog
  const byCat = {}
  try {
    const { data } = await supabase
      .from('service_types')
      .select('name, display_name, category')
      .eq('is_active', true)
    for (const s of (data || [])) {
      if (s.name === 'other') continue // shown separately as "Other / Not listed"
      ;(byCat[s.category] ||= []).push({ id: s.name, title: s.display_name })
    }
  } catch { /* fall through to built-in list */ }

  // Fallback to the built-in catalog if the table was empty/unreachable
  if (!Object.keys(byCat).length) {
    for (const c of CATEGORIES) {
      const list = (SERVICES_BY_CATEGORY[c.id] || []).map(s => ({ id: s.id, title: s.title }))
      if (list.length) byCat[c.title] = list
    }
  }

  const rank = c => { const i = CATEGORY_ORDER.indexOf(c); return i === -1 ? 999 : i }
  const cats = Object.keys(byCat).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  for (const c of cats) byCat[c].sort((a, b) => a.title.localeCompare(b.title))

  _catalog = { categories: cats.map(c => ({ id: c, title: c })), byCat }
  _catalogAt = Date.now()
  return _catalog
}

function serviceTitleFrom(catalog, id) {
  for (const list of Object.values(catalog.byCat)) {
    const f = list.find(s => s.id === id)
    if (f) return f.title
  }
  return id
}

// ── MAIN ENTRY POINT ──────────────────────────────────────────────────────────
// Sessions live in memory for speed but are ALSO persisted to Supabase, so a
// server restart or deploy in the middle of someone's flow doesn't lose their
// place (that was the "picked a vendor, jumped back to categories" bug). On each
// message we rehydrate from the DB if memory doesn't have it, then save at the end.
export async function handleIncomingMessage(phone, msg, displayName) {
  if (!sessions.has(phone)) {
    const restored = await loadSession(phone)
    if (restored) sessions.set(phone, restored)
  }
  try {
    await routeIncomingMessage(phone, msg, displayName)
  } finally {
    await persistSession(phone)
  }
}

async function routeIncomingMessage(phone, msg, displayName) {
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

  const trimmed = text.trim()
  const lower = trimmed.toLowerCase()
  const existing = sessions.get(phone) || { step: 'idle' }
  // Persist the WhatsApp display name across the session once we have it
  const name = displayName || existing.name || null
  const session = { ...existing, name }

  // Global escape — restart from anywhere
  if (['menu', 'cancel', 'restart'].includes(lower)) {
    sessions.set(phone, { step: 'idle', name })
    await handleIdle(phone, 'menu', { step: 'idle', name })
    return
  }

  // Global back — step backwards in the flow
  if (trimmed === BACK || lower === 'back') {
    await handleBack(phone, session)
    return
  }

  // Admin commands
  if (isAdmin(phone)) {
    const handled = await handleAdminCommand(phone, trimmed)
    if (handled) return
  }

  // Rating button response — after the star rating, invite a short written review.
  if (trimmed.match(/^rate_\d_[a-f0-9-]{36}$/)) {
    const res = await handleRating(phone, trimmed)
    if (res && res.ok) {
      sessions.set(phone, { step: 'awaiting_review', name, review: res })
      await sendMessage(phone,
        `💬 Would you like to add a few words about *${res.vendorName}*? Your comment may be shown to help others trust the platform.\n\nReply with your comment, or type *SKIP*.`)
    }
    return
  }

  // Vendor YES/NO response
  const vendorMatch = trimmed.match(/^(yes|no)\s+([a-f0-9-]{36})$/i)
  if (vendorMatch) {
    await handleVendorResponse(phone, vendorMatch[1].toLowerCase(), vendorMatch[2])
    return
  }

  // Buyer rates their most recent vendor (no codes to type)
  if (lower === 'rate') {
    await handleRateRequest(phone)
    return
  }

  // Report a problem / complaint: REPORT <ID> <reason>
  if (lower.startsWith('report')) {
    await handleReport(phone, trimmed)
    return
  }

  // Switch vendor within the paid 1-hour grace window
  if (lower === 'switch') {
    await handleSwitch(phone, session)
    return
  }

  // Start the receipt / invoice maker (vendors issuing receipts to customers)
  if (lower === 'receipt' || lower === 'invoice' || lower === 'receipts') {
    await startReceiptFlow(phone, sessions, lower === 'invoice' ? 'INVOICE' : 'RECEIPT')
    return
  }

  // Driver status commands (ONLINE/OFFLINE/DONE + their buttons) — only act for
  // registered drivers, and typed words only when idle so they never hijack
  // another flow. Returns false for everyone else so nothing changes.
  if (await handleDriverCommand(phone, trimmed, session, sessions)) return

  // A registered vendor can add/update their NIN any time to get verified (e.g.
  // a driver approved before NIN was required, or anyone wanting the badge).
  if ((!session.step || session.step === 'idle') &&
      ['nin', 'my nin', 'add nin', 'update nin', 'verify me'].includes(lower)) {
    await startNinUpdate(phone)
    return
  }

  switch (session.step) {
    case 'awaiting_nin':
      await handleNinInput(phone, trimmed, session)
      break
    case 'awaiting_review':
      await handleReviewComment(phone, trimmed, session)
      break
    case 'receipt_customer':
      await handleReceiptCustomer(phone, trimmed, session, sessions)
      break
    case 'receipt_items':
      await handleReceiptItems(phone, trimmed, session, sessions)
      break
    case 'receipt_discount':
      await handleReceiptDiscount(phone, trimmed, session, sessions)
      break
    case 'receipt_type':
      await handleReceiptType(phone, trimmed, session, sessions)
      break
    case 'idle':
      await handleIdle(phone, lower, session)
      break
    case 'awaiting_custom_service':
      await handleCustomService(phone, trimmed, session)
      break
    case 'selecting_category':
      await handleCategorySelect(phone, trimmed, session)
      break
    case 'selecting_service':
      await handleServiceSelect(phone, trimmed, session)
      break
    case 'confirm_location':
      await handleConfirmLocation(phone, trimmed, session)
      break
    case 'selecting_state':
      await handleStateSelect(phone, trimmed, session)
      break
    case 'selecting_lga':
      await handleLgaSelect(phone, trimmed, session)
      break
    case 'selecting_vendor':
      await handleVendorSelect(phone, trimmed, session)
      break
    case 'awaiting_area_text':
      await handleAreaText(phone, trimmed, session)
      break
    case 'awaiting_location':
      await handleLocationInput(phone, msg, trimmed, session)
      break
    case 'driver_going_online':
      await handleDriverGoOnlineLocation(phone, msg, session, sessions)
      break
    case 'awaiting_description':
      await handleDescription(phone, trimmed, session)
      break
    default:
      sessions.set(phone, { step: 'idle' })
      await handleIdle(phone, lower, { step: 'idle' })
  }
}

// ── IDLE / WELCOME ─────────────────────────────────────────────────────────────
async function handleIdle(phone, text, session) {
  // Match whole words only. Using substring .includes() here was a bug: a stray
  // tap on an OLD list row (e.g. a vendor id "v::…1…" that contains "1") was read
  // as "find a service" and restarted the flow at the category list.
  const hasWord = words => words.some(w => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`, 'i').test(text))

  // Handle explicit button taps / clear intents FIRST so they aren't swallowed
  // by the welcome fallback.
  if (text === 'find_service' || text === '1' || hasWord(['find', 'need', 'looking', 'service'])) {
    await renderCategories(phone, 0)
    sessions.set(phone, { step: 'selecting_category', data: {}, pager: { kind: 'category', page: 0 } })
    return
  }

  if (text === 'be_a_vendor' || text === '2' || hasWord(['register', 'vendor', 'join'])) {
    await sendMessage(phone,
      `To register as a vendor, fill in this short form — takes 3 minutes:\n\n👉 ${REG_URL}\n\nYou will need:\n• Your passport photo\n• A short 30-second video introduction\n• Your service area / town\n\nOnce submitted, we review and activate your profile within *24 hours*. You will be notified on WhatsApp.`)
    return
  }

  if (text === 'help_info' || text.includes('help') || text.includes('about')) {
    await sendMessage(phone,
      `*About LocalConnect*\n\nWe connect people who need local services with verified nearby vendors.\n\n*How it works:*\n1. Tell us what you need\n2. Pick your state & area\n3. We show available vendors nearest to you\n4. You pick one and pay a small connection fee (₦${process.env.CONNECTION_FEE_NAIRA || 500})\n5. Get the vendor's contact directly\n\n*Services:* Home repairs, cleaning, events, fashion, retail, tech, transport, health, food & more.\n\n*Safety:* All vendors are registered with photo, video ID and phone verification.\n\nType *MENU* anytime to restart.`)
    return
  }

  // A registered, active driver gets a driver welcome (with Go Online) instead.
  if (await maybeDriverWelcome(phone, sessions)) return

  // Anything else → welcome menu
  const greeting = session.name ? `Hi *${session.name}*! ` : ''
  await sendButtons(phone,
    `${greeting}Welcome to *LocalConnect*!\n\nFind trusted local service providers near you — fast and verified.\n\nWhat would you like to do?`,
    [
      { id: 'find_service',  title: 'Find a Service' },
      { id: 'be_a_vendor',   title: 'Register as Vendor' },
      { id: 'help_info',     title: 'Help / About' },
    ],
    { headerImage: WELCOME_BANNER }
  )
  sessions.set(phone, { step: 'idle', name: session.name })
}

// ── NIN / VERIFICATION ──────────────────────────────────────────────────────────
// Lets an already-registered vendor add or update their NIN over WhatsApp. Their
// number is their identity, so no extra auth is needed.
async function startNinUpdate(phone) {
  const { data: v } = await supabase
    .from('vendors').select('id, full_name, nin').eq('phone', phone).maybeSingle()
  if (!v) {
    await sendMessage(phone, `We couldn't find a vendor profile for this number. If you haven't registered yet, do it here:\n${REG_URL}`)
    return
  }
  sessions.set(phone, { step: 'awaiting_nin', vendorId: v.id, name: v.full_name })
  await sendMessage(phone,
    `Please reply with your *11-digit NIN* (National Identity Number) to ${v.nin ? 'update it' : 'verify your profile and earn a Verified badge'}.\n\nType *MENU* to cancel.`)
}

async function handleNinInput(phone, text, session) {
  const nin = String(text || '').replace(/\D/g, '')
  if (!/^\d{11}$/.test(nin)) {
    await sendMessage(phone, `That doesn't look right. Please reply with your *11-digit NIN* (numbers only), or type *MENU* to cancel.`)
    return
  }
  await supabase.from('vendors').update({ nin, verified_badge: true }).eq('id', session.vendorId)
  sessions.set(phone, { step: 'idle', name: session.name })
  await sendMessage(phone,
    `✅ Thank you! Your NIN has been saved and your profile now carries a *Verified badge* ✅. This builds trust and helps you win more jobs.`)
}

// Store a customer's written review. Only 4★+ reviews are auto-approved for
// public display (testimonials / adverts); lower ones are kept as private feedback.
async function handleReviewComment(phone, text, session) {
  const t = String(text || '').trim()
  const r = session.review || {}
  if (/^skip$/i.test(t) || t.length < 3) {
    sessions.set(phone, { step: 'idle', name: session.name })
    await sendMessage(phone, `No problem — thank you for your rating! Type *MENU* anytime.`)
    return
  }
  const comment = t.slice(0, 400)
  await supabase.from('reviews').insert({
    job_id: r.jobId, vendor_id: r.vendorId, vendor_name: r.vendorName,
    buyer_phone: phone, buyer_name: session.name || null,
    rating: r.rating, comment,
    approved: (r.rating || 0) >= 4
  })

  // Forward the review to a dedicated WhatsApp inbox so the team can screenshot
  // and post it. Set REVIEW_WHATSAPP (falls back to the first ADMIN_PHONES).
  try {
    const inbox = (process.env.REVIEW_WHATSAPP || process.env.ADMIN_PHONES || '').split(',')[0].trim()
    if (inbox) {
      const stars = '⭐'.repeat(Math.max(1, Math.min(5, r.rating || 5)))
      await sendMessage(inbox,
        `${stars} *New Review*\n\n"${comment}"\n\n— *${session.name || 'Customer'}*${r.vendorName ? ' on ' + r.vendorName : ''}\nvia LocalConnect`)
    }
  } catch { /* forwarding is best-effort */ }

  sessions.set(phone, { step: 'idle', name: session.name })
  await sendMessage(phone, `🙏 Thank you! Your review has been saved and helps others trust LocalConnect.`)
}

// ── PAGINATED LIST HELPERS ──────────────────────────────────────────────────────
function paginate(items, page) {
  const start = page * PAGE
  const slice = items.slice(start, start + PAGE)
  const hasMore = start + PAGE < items.length
  return { slice, hasMore }
}

// Append "◂ Back" and "Show more ▸" navigation rows (kept within the 10-row cap).
function withNav(rows, { hasMore, extraLastRow } = {}) {
  rows.push({ id: BACK, title: '◂ Back' })
  if (hasMore) rows.push({ id: MORE, title: 'Show more ▸' })
  else if (extraLastRow) rows.push(extraLastRow)
  return rows
}

async function renderCategories(phone, page) {
  const { categories } = await getCatalog()
  const { slice, hasMore } = paginate(categories, page)
  const rows = withNav(slice.map(c => ({ id: c.id, title: c.title.slice(0, 24) })), { hasMore })
  await sendList(phone, 'What service do you need? Select the category that best matches.', 'Categories',
    [{ title: 'Service Categories', rows }])
}

async function renderServices(phone, categoryId, page) {
  const { byCat } = await getCatalog()
  const all = byCat[categoryId] || []
  const { slice, hasMore } = paginate(all, page)
  const rows = withNav(slice.map(s => ({ id: s.id, title: s.title.slice(0, 24) })),
    { hasMore, extraLastRow: { id: 'other', title: 'Other / Not listed' } })
  await sendList(phone, `Select the service you need under *${categoryId}*:`, 'Services',
    [{ title: categoryId.slice(0, 24), rows }])
}

async function renderStates(phone, page) {
  const { slice, hasMore } = paginate(STATES, page)
  const rows = withNav(slice.map(s => ({ id: s.id, title: s.title })), { hasMore })
  await sendList(phone, 'Which *state* do you need the service in?', 'Select State',
    [{ title: 'States', rows }])
}

async function renderLgas(phone, stateId, page) {
  const all = (LGAS_BY_STATE[stateId] || []).map(name => ({ id: name, title: name }))
  const { slice, hasMore } = paginate(all, page)
  const rows = withNav(slice.map(r => ({ id: r.id, title: r.title })), { hasMore })
  await sendList(phone, `Select your *Local Government Area* in ${stateTitle(stateId)}:`, 'Select LGA',
    [{ title: `${stateTitle(stateId)} LGAs`, rows }])
}

// Buyer-picks-vendor list. Each row id is `v::<uuid>`.
async function renderVendors(phone, session, page) {
  const candidates = session.data.candidates || []
  const { slice, hasMore } = paginate(candidates, page)
  const rows = slice.map(v => {
    // Only show a precise "X.Xkm" when the vendor actually shared GPS. Vendors
    // pinned to their state-center fallback would otherwise show a misleading
    // exact distance — for those we show their town only.
    const bits = [
      v.rating > 0 ? '⭐' + v.rating : 'New',
      (v.distance_km != null && v.location_precise) ? v.distance_km.toFixed(1) + 'km' : null,
      v.place || null,
      v.vehicle || null,
      v.nin_verified ? '✅' : null
    ].filter(Boolean)
    return {
      id: `v::${v.id}`,
      title: v.full_name?.slice(0, 24) || 'Vendor',
      description: bits.join(' · ').slice(0, 72)
    }
  })
  withNav(rows, { hasMore })
  await sendList(phone, `Choose a *${session.data.serviceLabel}* — these are available near you. The one you pick gets the job.`,
    'Choose Vendor', [{ title: 'Available Vendors', rows }])
}

// ── CATEGORY → SERVICE ──────────────────────────────────────────────────────────
async function handleCategorySelect(phone, rowId, session) {
  if (rowId === MORE) {
    const page = (session.pager?.page || 0) + 1
    await renderCategories(phone, page)
    sessions.set(phone, { ...session, pager: { kind: 'category', page } })
    return
  }

  const { byCat } = await getCatalog()
  if (!byCat[rowId]) {
    await renderCategories(phone, 0)
    sessions.set(phone, { ...session, pager: { kind: 'category', page: 0 } })
    return
  }

  await renderServices(phone, rowId, 0)
  sessions.set(phone, { step: 'selecting_service', data: { category: rowId }, pager: { kind: 'service', page: 0, ctx: rowId } })
}

async function handleServiceSelect(phone, rowId, session) {
  if (rowId === MORE) {
    const page = (session.pager?.page || 0) + 1
    await renderServices(phone, session.pager.ctx, page)
    sessions.set(phone, { ...session, pager: { ...session.pager, page } })
    return
  }

  if (rowId === 'other') {
    await sendMessage(phone,
      `No problem! Please type exactly what service you need (e.g. *Sign Writing*, *Soap Making*, *Fashion Photography*) and we will search for it.`)
    sessions.set(phone, { ...session, step: 'awaiting_custom_service' })
    return
  }

  // A location-confirmation button can land here if the buyer scrolls up and taps
  // a button on an OLDER message after the flow has moved on. Route it to the
  // location handler instead of mistaking the button id for a service name.
  if (rowId === 'loc_use' || rowId === 'loc_gps' || rowId === 'loc_change') {
    await handleConfirmLocation(phone, rowId, session)
    return
  }

  let serviceLabel = null
  const { byCat } = await getCatalog()
  for (const services of Object.values(byCat)) {
    const found = services.find(s => s.id === rowId)
    if (found) { serviceLabel = found.title; break }
  }

  // Unknown id (e.g. a stale button tap from a previous message) — re-show the
  // current list rather than echoing the raw id back to the user.
  if (!serviceLabel) {
    const cat = session.data?.category
    if (cat && byCat[cat]) {
      await renderServices(phone, cat, 0)
      sessions.set(phone, { ...session, step: 'selecting_service', pager: { kind: 'service', page: 0, ctx: cat } })
    } else {
      await renderCategories(phone, 0)
      sessions.set(phone, { step: 'selecting_category', data: {}, pager: { kind: 'category', page: 0 } })
    }
    return
  }

  await promptLocation(phone, { step: 'selecting_service', data: { ...session.data, serviceType: rowId, serviceLabel } })
}

async function handleCustomService(phone, text, session) {
  if (!text || text.length < 3) {
    await sendMessage(phone, `Please type what service you need (at least 3 characters).`)
    return
  }

  // Try to map the free text to a real service we offer.
  const catalog = await getCatalog()
  const mapped = await mapServiceText(text, catalog)

  if (mapped) {
    await sendMessage(phone, `Got it — that falls under our *${mapped.title}* service. Let me find one near you.`)
    await promptLocation(phone, {
      step: 'awaiting_custom_service',
      data: { ...session.data, serviceType: mapped.id, serviceLabel: mapped.title, customText: text }
    })
    return
  }

  // Genuinely not something we list yet — record the demand and let them know.
  const buyer = await getOrCreateBuyer(phone, session.name)
  await recordDemand({
    phone, rawText: text, serviceKey: null, matched: false,
    state: buyer?.state, lga: buyer?.lga, area: buyer?.area
  })
  sessions.set(phone, { step: 'idle', name: session.name })
  await sendMessage(phone,
    `Thank you. We don't have a *${text}* provider on LocalConnect around you yet.\n\nWe have noted your request and will alert you as soon as someone who does that joins. 🙏\n\nType *MENU* to search for another service.`)
}

// ── LOCATION FLOW ───────────────────────────────────────────────────────────────
// If the buyer already has a saved area, offer to reuse it; otherwise ask state → LGA.
async function promptLocation(phone, session) {
  const buyer = await getOrCreateBuyer(phone, session.name)

  if (buyer?.state && buyer?.lga) {
    await sendButtons(phone,
      `You need a *${session.data.serviceLabel}*.\n\nLast time you were in *${buyer.lga}, ${stateTitle(buyer.state)}*. Is this still your location?`,
      [
        { id: 'loc_use',    title: 'Yes, use this' },
        { id: 'loc_change', title: 'Change area' },
        { id: 'loc_gps',    title: 'Share GPS pin' },
      ]
    )
    sessions.set(phone, { ...session, step: 'confirm_location' })
    return
  }

  await renderStates(phone, 0)
  sessions.set(phone, { ...session, step: 'selecting_state', pager: { kind: 'state', page: 0 } })
}

async function handleConfirmLocation(phone, rowId, session) {
  const buyer = await getOrCreateBuyer(phone, session.name)

  if (rowId === 'loc_use') {
    const coords = buyer.default_location?.coordinates // [lng, lat]
    const lat = coords?.[1] ?? STATE_CENTERS[buyer.state]?.[0]
    const lng = coords?.[0] ?? STATE_CENTERS[buyer.state]?.[1]
    const locationText = buyer.area ? `${buyer.area}, ${buyer.lga}` : `${buyer.lga}, ${stateTitle(buyer.state)}`
    await proceedAfterLocation(phone, session, {
      state: buyer.state, lga: buyer.lga, area: buyer.area, lat, lng, locationText
    })
    return
  }

  if (rowId === 'loc_gps') {
    sessions.set(phone, { ...session, step: 'awaiting_location', data: { ...session.data, state: buyer.state, lga: buyer.lga } })
    await sendLocationRequest(phone, '📍 Tap the button below to share your current location — it helps us find the closest vendors to you.')
    return
  }

  // loc_change (or anything else) → restart state selection
  await renderStates(phone, 0)
  sessions.set(phone, { ...session, step: 'selecting_state', pager: { kind: 'state', page: 0 } })
}

async function handleStateSelect(phone, rowId, session) {
  if (rowId === MORE) {
    const page = (session.pager?.page || 0) + 1
    await renderStates(phone, page)
    sessions.set(phone, { ...session, pager: { kind: 'state', page } })
    return
  }

  const state = STATES.find(s => s.id === rowId)
  if (!state) {
    await renderStates(phone, 0)
    sessions.set(phone, { ...session, pager: { kind: 'state', page: 0 } })
    return
  }

  // States without a tappable LGA list → ask the buyer to type their area
  if (!LGAS_BY_STATE[rowId]) {
    sessions.set(phone, { ...session, step: 'awaiting_area_text', data: { ...session.data, state: rowId } })
    await sendMessage(phone,
      `You selected *${state.title}*.\n\nPlease type your *town / area* (e.g. _"Kano Municipal"_ or _"Lokoja GRA"_) so we can match you with the nearest vendor.`)
    return
  }

  await renderLgas(phone, rowId, 0)
  sessions.set(phone, { ...session, step: 'selecting_lga', data: { ...session.data, state: rowId }, pager: { kind: 'lga', page: 0, ctx: rowId } })
}

async function handleLgaSelect(phone, rowId, session) {
  if (rowId === MORE) {
    const page = (session.pager?.page || 0) + 1
    await renderLgas(phone, session.pager.ctx, page)
    sessions.set(phone, { ...session, pager: { ...session.pager, page } })
    return
  }

  const state = session.data.state
  const validLga = (LGAS_BY_STATE[state] || []).includes(rowId)
  if (!validLga) {
    await renderLgas(phone, state, 0)
    sessions.set(phone, { ...session, pager: { kind: 'lga', page: 0, ctx: state } })
    return
  }

  // LGA chosen — offer optional GPS pin for precise matching
  sessions.set(phone, { ...session, step: 'awaiting_location', data: { ...session.data, lga: rowId } })
  await sendLocationRequest(phone,
    `Great — *${rowId}, ${stateTitle(state)}*.\n\nFor the most accurate match, tap the button below to share your location.\n\nOr reply *SKIP* to continue with ${rowId}.`)
}

async function handleAreaText(phone, text, session) {
  if (!text || text.length < 2) {
    await sendMessage(phone, `Please type your town or area (at least 2 characters).`)
    return
  }
  sessions.set(phone, { ...session, step: 'awaiting_location', data: { ...session.data, lga: text, area: text } })
  await sendLocationRequest(phone,
    `Got it — *${text}*.\n\nTap the button below to share your location for the most accurate match, or reply *SKIP* to continue.`)
}

// ── LOCATION (GPS pin or SKIP) ───────────────────────────────────────────────────
async function handleLocationInput(phone, msg, text, session) {
  const state = session.data.state
  const lga = session.data.lga
  let lat, lng, area = session.data.area, locationText

  if (msg.type === 'location') {
    lat = msg.location?.latitude
    lng = msg.location?.longitude
    locationText = msg.location?.name || `${lga}, ${stateTitle(state)}`
  } else if (text.toLowerCase() === 'skip') {
    const center = STATE_CENTERS[state] || STATE_CENTERS.other
    lat = center[0]
    lng = center[1]
    locationText = area ? `${area}, ${lga}` : `${lga}, ${stateTitle(state)}`
  } else {
    // Treat any other typed text as the area name
    area = text
    const center = STATE_CENTERS[state] || STATE_CENTERS.other
    lat = center[0]
    lng = center[1]
    locationText = `${text}, ${lga}`
  }

  await proceedAfterLocation(phone, session, { state, lga, area, lat, lng, locationText })
}

async function proceedAfterLocation(phone, session, loc) {
  // Persist the buyer's location so we don't ask again next time
  await saveBuyerLocation(phone, loc)
  await showVendors(phone, { step: 'selecting_vendor', data: { ...session.data, ...loc } })
}

// Show all available vendors near the buyer so THEY pick one (no accept/reject step).
async function showVendors(phone, session) {
  const { lat, lng, serviceType, serviceLabel, locationText } = session.data

  let vendors = []
  try {
    // Ride/dispatch services match on online drivers' live location; everything
    // else uses the normal nearby-vendor search.
    vendors = isLiveDriverService(serviceType)
      ? await getNearbyDriversByCoords(lat, lng, serviceType)
      : await getNearbyVendorsByCoords(lat, lng, serviceType)
  } catch (err) {
    vendors = []
  }

  if (!vendors.length) {
    const d = session.data
    await recordDemand({
      phone, rawText: serviceLabel, serviceKey: serviceType, matched: false,
      state: d.state, lga: d.lga, area: d.area, latitude: d.lat, longitude: d.lng
    })
    sessions.set(phone, { step: 'idle' })
    await sendMessage(phone,
      `We couldn't find any *${serviceLabel}* vendor around *${locationText}* yet — we searched your area and widened across the state.\n\nWe've noted your request and will alert you the moment one is available near you. Type *MENU* to search a different service.`)
    return
  }

  // Attach each vendor's place name (e.g. "Naze, Imo") so the buyer can see
  // WHERE a match is, not just how many km away — especially when the nearest
  // available vendor is in another town after the radius widened.
  try {
    const ids = vendors.map(v => v.id)
    const { data: places } = await supabase
      .from('vendors').select('id, area, city, state, is_driver, vehicle_type, vehicle_color, plate_number').in('id', ids)
    const byId = Object.fromEntries((places || []).map(p => [p.id, p]))
    for (const v of vendors) {
      const p = byId[v.id]
      if (!p) continue
      v.place = [p.area || p.city, p.state].filter(Boolean).join(', ')
      // For drivers, show the vehicle + plate so the rider knows what to look for.
      if (p.is_driver && (p.vehicle_type || p.plate_number)) {
        v.vehicle = [ [p.vehicle_color, p.vehicle_type].filter(Boolean).join(' '), p.plate_number ].filter(Boolean).join(' · ')
      }
    }
  } catch { /* place is optional — never block the match on it */ }

  const data = { ...session.data, candidates: vendors }
  sessions.set(phone, { step: 'selecting_vendor', data, pager: { kind: 'vendor', page: 0 } })
  await renderVendors(phone, { data }, 0)
}

async function handleVendorSelect(phone, rowId, session) {
  if (rowId === MORE) {
    const page = (session.pager?.page || 0) + 1
    await renderVendors(phone, session, page)
    sessions.set(phone, { ...session, pager: { ...session.pager, page } })
    return
  }

  const match = rowId.match(/^v::(.+)$/)
  const vendor = match && (session.data.candidates || []).find(v => v.id === match[1])
  if (!vendor) {
    await renderVendors(phone, session, 0)
    sessions.set(phone, { ...session, pager: { kind: 'vendor', page: 0 } })
    return
  }

  // SWITCH flow — already paid; re-dispatch to the newly chosen vendor, no description, no charge
  if (session.data.switching) {
    sessions.set(phone, { step: 'idle', data: { lastOrder: session.data.lastOrder } })
    await dispatchToChosenVendor(phone, vendor, session.data.switchRequestId, {
      serviceLabel: session.data.serviceLabel, locationText: session.data.locationText,
      description: null, distance: vendor.distance_km, alreadyPaid: true
    })
    return
  }

  sessions.set(phone, {
    step: 'awaiting_description',
    data: { ...session.data, selectedVendorId: vendor.id, selectedVendorName: vendor.full_name, selectedVendorDistance: vendor.distance_km }
  })

  await sendMessage(phone,
    `You picked *${vendor.full_name}*.\n\nAny details about the job? (Optional)\n\nFor example: _"leaking pipe under kitchen sink"_ or _"full house cleaning, 3 bedrooms"_.\n\nOr reply *SKIP* to continue.`)
}

// Step backwards one level in the flow.
async function handleBack(phone, session) {
  const step = session.step
  const d = session.data || {}

  if (step === 'selecting_service') {
    await renderCategories(phone, 0)
    sessions.set(phone, { step: 'selecting_category', data: d, pager: { kind: 'category', page: 0 } })
    return
  }
  if (step === 'selecting_state' || step === 'confirm_location' || step === 'awaiting_custom_service') {
    if (d.category) {
      await renderServices(phone, d.category, 0)
      sessions.set(phone, { step: 'selecting_service', data: d, pager: { kind: 'service', page: 0, ctx: d.category } })
    } else {
      await renderCategories(phone, 0)
      sessions.set(phone, { step: 'selecting_category', data: d, pager: { kind: 'category', page: 0 } })
    }
    return
  }
  if (step === 'selecting_lga' || step === 'awaiting_area_text') {
    await renderStates(phone, 0)
    sessions.set(phone, { ...session, step: 'selecting_state', pager: { kind: 'state', page: 0 } })
    return
  }
  if (step === 'awaiting_location') {
    if (d.state && LGAS_BY_STATE[d.state]) {
      await renderLgas(phone, d.state, 0)
      sessions.set(phone, { ...session, step: 'selecting_lga', pager: { kind: 'lga', page: 0, ctx: d.state } })
    } else {
      await renderStates(phone, 0)
      sessions.set(phone, { ...session, step: 'selecting_state', pager: { kind: 'state', page: 0 } })
    }
    return
  }
  if (step === 'selecting_vendor') {
    await promptLocation(phone, { step, data: { serviceType: d.serviceType, serviceLabel: d.serviceLabel, category: d.category } })
    return
  }
  if (step === 'awaiting_description') {
    await renderVendors(phone, session, 0)
    sessions.set(phone, { ...session, step: 'selecting_vendor', pager: { kind: 'vendor', page: 0 } })
    return
  }
  // Anything else → main menu
  sessions.set(phone, { step: 'idle' })
  await handleIdle(phone, 'menu', { step: 'idle' })
}

// ── DESCRIPTION → MATCH THE SELECTED VENDOR ──────────────────────────────────────
async function handleDescription(phone, text, session) {
  const description = text.toLowerCase() === 'skip' ? null : text
  const { serviceType, serviceLabel, lat, lng, locationText, selectedVendorId } = session.data

  sessions.set(phone, { step: 'idle' })

  if (!selectedVendorId) {
    await sendMessage(phone, `Something went wrong — no vendor selected. Please type *MENU* and try again.`)
    return
  }

  const buyer = await getOrCreateBuyer(phone, session.name)

  const locationPoint = (lat && lng)
    ? `POINT(${lng} ${lat})`
    : 'POINT(7.4898 5.0220)' // fallback: Umuahia

  const { data: request, error } = await supabase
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

  if (error || !request) {
    await sendMessage(phone, `Something went wrong creating your request. Please type *MENU* and try again.`)
    return
  }

  const { data: vendor } = await supabase
    .from('vendors')
    .select('*')
    .eq('id', selectedVendorId)
    .single()

  if (!vendor) {
    await sendMessage(phone, `That vendor is no longer available. Please type *MENU* to choose another.`)
    return
  }

  // Remember this order so a later SWITCH can reuse the candidate list
  const lastOrder = {
    requestId: request.id,
    candidates: session.data.candidates,
    serviceLabel, locationText, matchedVendorId: vendor.id
  }
  sessions.set(phone, { step: 'idle', data: { lastOrder } })

  // The chosen vendor must CONFIRM first; the buyer pays after the vendor accepts.
  await dispatchToChosenVendor(phone, vendor, request.id, {
    serviceLabel, locationText, description,
    distance: session.data.selectedVendorDistance, alreadyPaid: false
  })
}

// Create a dispatch_log for the chosen vendor, ask them to Accept/Decline, and
// tell the buyer we're waiting. Used by both new orders and the SWITCH flow.
async function dispatchToChosenVendor(buyerPhone, vendor, requestId, ctx) {
  const { serviceLabel, locationText, description, distance, alreadyPaid } = ctx
  const { data: log } = await supabase
    .from('dispatch_log')
    .insert({ request_id: requestId, vendor_id: vendor.id, distance_km: distance || null })
    .select()
    .single()

  await sendButtons(vendor.phone,
    `🔔 *New job request!*\n\nA customer needs a *${serviceLabel}* at *${locationText}*.\n📝 ${description || 'No extra details'}\n\nDo you accept this job?`,
    [
      { id: `yes ${log.id}`, title: '✅ Accept' },
      { id: `no ${log.id}`,  title: '✕ Decline' }
    ])

  const tail = alreadyPaid
    ? `Once they accept, you'll get their contact at *no extra charge*.`
    : `Once they accept, you pay a small *₦${process.env.CONNECTION_FEE_NAIRA || 500}* connection fee to LocalConnect to unlock their contact.`
  await sendMessage(buyerPhone,
    `Request sent to *${vendor.full_name}*. ⏳\n\nWaiting for them to confirm. ${tail}\n\nIf they don't respond, reply *MENU* to pick another vendor.`)
}

// SWITCH — within the paid 1-hour window, let the buyer pick another vendor free.
async function handleSwitch(phone, session) {
  const lastOrder = session.data?.lastOrder
  const buyer = await getOrCreateBuyer(phone, session.name)

  const { data: job } = await supabase
    .from('jobs')
    .select('id, request_id, vendor_id, dispute_deadline')
    .eq('buyer_id', buyer.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!job || !job.dispute_deadline || new Date(job.dispute_deadline) < new Date()) {
    await sendMessage(phone, `You don't have an active switch window. The free 1-hour window to change vendor either hasn't started (pay first) or has closed.`)
    return
  }
  if (!lastOrder || lastOrder.requestId !== job.request_id || !(lastOrder.candidates || []).length) {
    await sendMessage(phone, `I can't reload your vendor list automatically. Reply *MENU* to search again — you won't be charged again within your window.`)
    return
  }

  const candidates = lastOrder.candidates.filter(v => v.id !== job.vendor_id)
  if (!candidates.length) {
    await sendMessage(phone, `There are no other vendors from your earlier list. Reply *MENU* to search again.`)
    return
  }

  const data = {
    candidates, serviceLabel: lastOrder.serviceLabel, locationText: lastOrder.locationText,
    switching: true, switchRequestId: job.request_id, lastOrder
  }
  sessions.set(phone, { step: 'selecting_vendor', data, pager: { kind: 'vendor', page: 0 } })
  await sendMessage(phone, `Okay — pick another vendor for the same job. No extra charge.`)
  await renderVendors(phone, { data }, 0)
}

// ── VENDOR RESPONSE ───────────────────────────────────────────────────────────
async function handleVendorResponse(phone, response, dispatchLogId) {
  try {
    // Resolve the vendor by phone first (dispatch_log stores vendor UUID, not phone)
    const { data: vendor } = await supabase
      .from('vendors')
      .select('*')
      .eq('phone', phone)
      .single()

    if (!vendor) {
      await sendMessage(phone, `We could not find your vendor profile. Please contact support.`)
      return
    }

    const log = await vendorResponds(dispatchLogId, vendor.id, response)

    if (response === 'yes') {
      const { data: request } = await supabase
        .from('service_requests')
        .select('*, buyers(*)')
        .eq('id', log.request_id)
        .single()

      const receiptTip = `\n\n🧾 After the job, type *RECEIPT* to send the customer a receipt.`

      if (request?.connection_fee_paid) {
        // Switch scenario — the buyer already paid; hand over the job and contact now
        await supabase.from('jobs').update({ vendor_id: vendor.id }).eq('request_id', log.request_id)
        await sendMessage(phone,
          `Job accepted! ✅\n\nThe customer is now connected with you. They will reach out to you shortly to arrange the job and the price.\n\nPlease keep your line open.${receiptTip}`)
        if (request.buyers) await sendVendorContactToBuyer(request.buyers, vendor)
      } else {
        await sendMessage(phone,
          `Job accepted! ✅\n\nThe customer will pay LocalConnect a small fee to unlock your contact, then reach out to you to arrange the job and the price.\n\nPlease keep your line open.${receiptTip}`)
        if (request) {
          await notifyBuyerVendorAccepted(request.buyers, vendor, log.request_id)
        }
      }
    } else {
      await sendMessage(phone,
        `Okay, no problem — you have declined this job.\n\nYou will be notified of the next job near you.`)

      // Let the buyer know so they can pick someone else (no charge yet)
      const { data: request } = await supabase
        .from('service_requests')
        .select('buyers(*)')
        .eq('id', log.request_id)
        .single()
      if (request?.buyers?.phone) {
        await sendMessage(request.buyers.phone,
          `Sorry, the vendor you picked is not available right now. Reply *MENU* to choose another vendor — you have not been charged.`)
      }
    }
  } catch (err) {
    const known = ['Already responded', 'Dispatch log not found']
    await sendMessage(phone,
      known.includes(err.message)
        ? `This job is no longer available — another vendor may have taken it, or it expired.`
        : `Something went wrong processing your response. Please try again or type *MENU* for help.`)
  }
}

// ── REPORT / COMPLAINT ────────────────────────────────────────────────────────
function phoneVariants(p) {
  const n = String(p).replace(/\D/g, '')
  const out = new Set([n])
  if (n.startsWith('234')) out.add('0' + n.slice(3))
  if (n.startsWith('0'))   out.add('234' + n.slice(1))
  return [...out]
}

async function handleReport(phone, text) {
  const m = text.match(/^report\s+(LC\d+)\s*([\s\S]*)$/i)
  if (!m) {
    await sendMessage(phone,
      `To report a problem, send:\n*REPORT <ID> <reason>*\n\nExample:\nREPORT LC00042 the vendor did not show up.\n\nThe ID is the LocalConnect code of the person (e.g. LC00042).`)
    return
  }
  const againstCode = m[1].toUpperCase()
  const reason = (m[2] || '').trim() || 'No reason given'

  const variants = phoneVariants(phone)
  let reporterCode = null
  const { data: b } = await supabase.from('buyers').select('code').in('phone', variants).maybeSingle()
  if (b?.code) reporterCode = b.code
  else {
    const { data: v } = await supabase.from('vendors').select('code').in('phone', variants).maybeSingle()
    if (v?.code) reporterCode = v.code
  }

  await supabase.from('disputes').insert({
    reporter_phone: phone, reporter_code: reporterCode, against_code: againstCode, reason, status: 'open'
  })

  await sendMessage(phone,
    `✅ Thank you. Your report against *${againstCode}* has been logged and our team will review it.${reporterCode ? `\n\nYour ID is *${reporterCode}*.` : ''}`)
}

// ── RATING ──────────────────────────────────────────────────────────────────
// Buyer types RATE to rate their most recent vendor (no job codes needed).
async function handleRateRequest(phone) {
  const buyer = await getOrCreateBuyer(phone, sessions.get(phone)?.name)
  const { data: job } = await supabase
    .from('jobs')
    .select('*')
    .eq('buyer_id', buyer.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!job) {
    await sendMessage(phone, `You don't have a recent vendor to rate yet. Type *MENU* to find a service.`)
    return
  }
  const { askBuyerToRate } = await import('./rating.js')
  await askBuyerToRate(buyer, job)
}

// ── HELPERS ───────────────────────────────────────────────────────────────────
async function getOrCreateBuyer(phone, name = null) {
  const clean = (name || '').trim() || null
  const { data: existing } = await supabase
    .from('buyers')
    .select('*')
    .eq('phone', phone)
    .single()

  if (existing) {
    // Backfill their WhatsApp display name the first time we have it, so the
    // admin Buyers page shows a name instead of just a number.
    if (clean && !existing.full_name) {
      await supabase.from('buyers').update({ full_name: clean }).eq('id', existing.id)
      existing.full_name = clean
    }
    return existing
  }

  const { data } = await supabase
    .from('buyers')
    .insert({ phone, phone_verified: true, full_name: clean })
    .select()
    .single()

  return data
}

async function saveBuyerLocation(phone, loc) {
  const patch = {
    state: loc.state || null,
    lga: loc.lga || null,
    area: loc.area || null,
    location_updated_at: new Date().toISOString(),
  }
  if (loc.lat && loc.lng) patch.default_location = `POINT(${loc.lng} ${loc.lat})`
  await supabase.from('buyers').update(patch).eq('phone', phone)
}

// ── DURABLE SESSIONS ────────────────────────────────────────────────────────────
// Persist conversation state so a restart/deploy mid-flow doesn't strand a user.
const SESSION_TTL_MS = 60 * 60 * 1000 // ignore anything older than an hour

async function loadSession(phone) {
  try {
    const { data } = await supabase
      .from('bot_sessions').select('data, updated_at').eq('phone', phone).maybeSingle()
    if (!data) return null
    if (Date.now() - new Date(data.updated_at).getTime() > SESSION_TTL_MS) return null
    return data.data || null
  } catch { return null }
}

async function persistSession(phone) {
  try {
    const s = sessions.get(phone)
    // Nothing worth keeping (fresh/idle with no order context) — drop the row so
    // the table stays small and a stale flow can't resurface later.
    const isEmpty = !s || ((!s.step || s.step === 'idle') && !s.data)
    if (isEmpty) {
      await supabase.from('bot_sessions').delete().eq('phone', phone)
      return
    }
    await supabase.from('bot_sessions')
      .upsert({ phone, data: s, updated_at: new Date().toISOString() })
  } catch { /* persistence is best-effort — never break a live reply */ }
}
