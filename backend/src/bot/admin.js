import { supabase } from '../db/supabase.js'

// Admin phone numbers — add yours here
const ADMIN_PHONES = (process.env.ADMIN_PHONES || '').split(',').map(p => p.trim())

export function isAdmin(phone) {
  const cleaned = phone.replace(/\D/g, '')
  return ADMIN_PHONES.some(p => p.replace(/\D/g, '') === cleaned)
}

export async function handleAdminCommand(phone, text, jid, sock) {
  const lower = text.toLowerCase().trim()

  if (lower === 'admin stats') {
    const [vendors, buyers, requests, jobs] = await Promise.all([
      supabase.from('vendors').select('id', { count: 'exact' }).eq('is_active', true),
      supabase.from('buyers').select('id', { count: 'exact' }),
      supabase.from('service_requests').select('id', { count: 'exact' }),
      supabase.from('jobs').select('id', { count: 'exact' }).eq('status', 'completed')
    ])

    await sock.sendMessage(jid, {
      text: `📊 *LocalConnect Stats*\n\n` +
        `✅ Active Vendors: ${vendors.count}\n` +
        `👥 Buyers: ${buyers.count}\n` +
        `📋 Total Requests: ${requests.count}\n` +
        `🎉 Completed Jobs: ${jobs.count}`
    })
    return true
  }

  if (lower === 'admin pending') {
    const { data } = await supabase
      .from('vendors')
      .select('id, full_name, phone, services, area, city, created_at')
      .eq('is_active', false)
      .order('created_at', { ascending: false })
      .limit(10)

    if (!data?.length) {
      await sock.sendMessage(jid, { text: `✅ No pending vendors to review.` })
      return true
    }

    const list = data.map((v, i) =>
      `${i + 1}. *${v.full_name}* — ${v.services.join(', ')} — ${v.city}\n   📞 ${v.phone}\n   ID: \`${v.id}\``
    ).join('\n\n')

    await sock.sendMessage(jid, {
      text: `📋 *Pending Vendor Reviews* (${data.length})\n\n${list}\n\n` +
        `To activate: reply *ACTIVATE <vendorId>*\n` +
        `To reject: reply *REJECT <vendorId>*`
    })
    return true
  }

  if (lower.startsWith('activate ')) {
    const vendorId = text.split(' ')[1]?.trim()
    if (!vendorId) return false

    const { data: vendor } = await supabase
      .from('vendors')
      .update({ is_active: true })
      .eq('id', vendorId)
      .select('full_name, phone')
      .single()

    if (!vendor) {
      await sock.sendMessage(jid, { text: `❌ Vendor not found with ID: ${vendorId}` })
      return true
    }

    await sock.sendMessage(jid, {
      text: `✅ *${vendor.full_name}* has been activated and can now receive jobs.`
    })

    // Notify the vendor
    const vendorJid = formatJid(vendor.phone)
    await sock.sendMessage(vendorJid, {
      text: `🎉 Congratulations *${vendor.full_name}*!\n\nYour LocalConnect vendor profile has been *approved and activated*.\n\nYou will now start receiving job notifications when clients near you need your services.\n\nMake sure your WhatsApp notifications are on! 🔔\n\nWelcome to LocalConnect! 🔗`
    })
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
      await sock.sendMessage(jid, { text: `❌ Vendor not found with ID: ${vendorId}` })
      return true
    }

    await supabase.from('vendors').delete().eq('id', vendorId)

    await sock.sendMessage(jid, {
      text: `❌ *${vendor.full_name}* has been rejected and removed.`
    })

    const vendorJid = formatJid(vendor.phone)
    await sock.sendMessage(vendorJid, {
      text: `Hi ${vendor.full_name.split(' ')[0]},\n\nUnfortunately your LocalConnect vendor application was not approved at this time.\n\nThis may be due to incomplete information or unclear photos/video.\n\nYou can re-apply with better photos and a clearer video introduction:\n👉 https://localconnect.ng/register`
    })
    return true
  }

  if (lower.startsWith('block ')) {
    const phone = text.split(' ')[1]?.trim()
    await supabase.from('buyers').update({ is_blocked: true }).eq('phone', phone)
    await sock.sendMessage(jid, { text: `🚫 Buyer ${phone} has been blocked.` })
    return true
  }

  return false
}

function formatJid(phone) {
  const cleaned = phone.replace(/\D/g, '')
  if (cleaned.startsWith('0')) return `234${cleaned.slice(1)}@s.whatsapp.net`
  return `${cleaned}@s.whatsapp.net`
}
