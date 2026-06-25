import { supabase } from '../db/supabase.js'
import { sendMessage } from './whatsapp.js'

const ADMIN_PHONES = (process.env.ADMIN_PHONES || '').split(',').map(p => p.trim().replace(/\D/g, ''))

export function isAdmin(phone) {
  return ADMIN_PHONES.includes(phone.replace(/\D/g, ''))
}

export async function handleAdminCommand(phone, text) {
  const lower = text.toLowerCase().trim()

  if (lower === 'admin stats') {
    const [vendors, buyers, requests, jobs] = await Promise.all([
      supabase.from('vendors').select('id', { count: 'exact' }).eq('is_active', true),
      supabase.from('buyers').select('id', { count: 'exact' }),
      supabase.from('service_requests').select('id', { count: 'exact' }),
      supabase.from('jobs').select('id', { count: 'exact' }).eq('status', 'completed')
    ])

    await sendMessage(phone,
      `*LocalConnect Stats*\n\n` +
      `Active Vendors: ${vendors.count}\n` +
      `Buyers: ${buyers.count}\n` +
      `Total Requests: ${requests.count}\n` +
      `Completed Jobs: ${jobs.count}`)
    return true
  }

  if (lower === 'admin pending') {
    const { data: rows } = await supabase
      .from('vendors')
      .select('id, full_name, phone, services, city, created_at, is_rejected')
      .eq('is_active', false)
      .order('created_at', { ascending: false })
      .limit(20)

    // Exclude rejected vendors in JS (safe before the is_rejected migration).
    const data = (rows || []).filter(v => !v.is_rejected).slice(0, 10)

    if (!data?.length) {
      await sendMessage(phone, `No pending vendors to review.`)
      return true
    }

    const list = data.map((v, i) =>
      `${i + 1}. *${v.full_name}* — ${(v.services || []).join(', ')} — ${v.city}\n   Phone: ${v.phone}\n   ID: ${v.id}`
    ).join('\n\n')

    await sendMessage(phone,
      `*Pending Vendor Reviews* (${data.length})\n\n${list}\n\n` +
      `To activate: reply *ACTIVATE <vendorId>*\n` +
      `To reject: reply *REJECT <vendorId>*`)
    return true
  }

  if (lower.startsWith('activate ')) {
    const vendorId = text.split(' ')[1]?.trim()
    if (!vendorId) return false

    const { data: vendor } = await supabase
      .from('vendors')
      .update({ is_active: true, activation_notified: true })
      .eq('id', vendorId)
      .select('full_name, phone')
      .single()

    if (!vendor) {
      await sendMessage(phone, `Vendor not found with ID: ${vendorId}`)
      return true
    }

    await sendMessage(phone, `${vendor.full_name} has been activated and can now receive jobs.`)

    await sendMessage(vendor.phone,
      `Congratulations *${vendor.full_name}*!\n\nYour LocalConnect vendor profile has been *approved and activated*.\n\nYou will now start receiving job notifications when clients near you need your services.\n\n🧾 *Tip:* After any job, type *RECEIPT* to instantly create a professional receipt for your customer.\n\nMake sure your WhatsApp notifications are on!\n\nWelcome to LocalConnect!`)
    return true
  }

  if (lower.startsWith('reject ')) {
    const vendorId = text.split(' ')[1]?.trim()
    if (!vendorId) return false

    const { data: vendor } = await supabase
      .from('vendors')
      .select('full_name, phone')
      .eq('id', vendorId)
      .single()

    if (!vendor) {
      await sendMessage(phone, `Vendor not found with ID: ${vendorId}`)
      return true
    }

    // Soft-delete — keep the row, photo, video and voice note as evidence for
    // fraud investigations. Never hard-delete (we need it to catch scammers).
    const { error: rejErr } = await supabase.from('vendors')
      .update({ is_active: false, is_rejected: true, rejected_at: new Date().toISOString() })
      .eq('id', vendorId)
    // Fallback if the is_rejected migration hasn't run yet — at least deactivate.
    if (rejErr) {
      await supabase.from('vendors').update({ is_active: false }).eq('id', vendorId)
    }
    await sendMessage(phone, `${vendor.full_name} has been rejected. Their record and media are kept for investigation.`)

    await sendMessage(vendor.phone,
      `Hi ${vendor.full_name.split(' ')[0]},\n\nUnfortunately your LocalConnect vendor application was not approved at this time.\n\nThis may be due to incomplete information or unclear photos/video.\n\nYou can re-apply with better photos and a clearer video introduction:\n${process.env.APP_URL?.replace('api', 'registration') || 'https://localconnect-registration.onrender.com'}`)
    return true
  }

  if (lower.startsWith('block ')) {
    const blockPhone = text.split(' ')[1]?.trim()
    await supabase.from('buyers').update({ is_blocked: true }).eq('phone', blockPhone)
    await sendMessage(phone, `Buyer ${blockPhone} has been blocked.`)
    return true
  }

  return false
}
