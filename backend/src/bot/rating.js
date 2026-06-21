import { supabase } from '../db/supabase.js'

export async function askBuyerToRate(buyer, job, sock, sendMessage) {
  const jid = formatJid(buyer.phone)
  await sock.sendMessage(jid, {
    text: `How was your experience with the vendor? ⭐\n\nReply with a number:\n\n5 - Excellent 🌟\n4 - Very Good 👍\n3 - Okay 😐\n2 - Not Great 👎\n1 - Bad 😞`,
    buttons: [
      { buttonId: `rate_5_${job.id}`, buttonText: { displayText: '⭐⭐⭐⭐⭐ Excellent' }, type: 1 },
      { buttonId: `rate_3_${job.id}`, buttonText: { displayText: '⭐⭐⭐ Okay' }, type: 1 },
      { buttonId: `rate_1_${job.id}`, buttonText: { displayText: '⭐ Bad' }, type: 1 },
    ],
    headerType: 1
  })
}

export async function handleRating(phone, buttonId, sock) {
  const match = buttonId.match(/^rate_(\d)_([a-f0-9-]{36})$/)
  if (!match) return false

  const rating = parseInt(match[1])
  const jobId = match[2]
  const jid = formatJid(phone)

  const { data: job } = await supabase
    .from('jobs')
    .select('*, vendors(*)')
    .eq('id', jobId)
    .single()

  if (!job) return false

  await supabase
    .from('jobs')
    .update({ buyer_rating: rating })
    .eq('id', jobId)

  // Update vendor's average rating
  const { data: allRatings } = await supabase
    .from('jobs')
    .select('buyer_rating')
    .eq('vendor_id', job.vendor_id)
    .not('buyer_rating', 'is', null)

  if (allRatings?.length) {
    const avg = allRatings.reduce((sum, r) => sum + r.buyer_rating, 0) / allRatings.length
    await supabase
      .from('vendors')
      .update({
        rating: Math.round(avg * 100) / 100,
        total_reviews: allRatings.length
      })
      .eq('id', job.vendor_id)
  }

  const stars = '⭐'.repeat(rating)
  const messages = {
    5: `${stars} Thank you! Excellent rating submitted. Your feedback helps other clients find great vendors. 🙏`,
    4: `${stars} Thank you for your rating! Great to hear it went well. 🙏`,
    3: `${stars} Thank you for your feedback. We'll keep improving! 🙏`,
    2: `${stars} Sorry to hear it wasn't great. We'll use this to improve vendor quality. 🙏`,
    1: `${stars} We're sorry about your experience. This vendor's profile has been flagged for review. 🙏`
  }

  await sock.sendMessage(jid, { text: messages[rating] || messages[3] })

  // Flag for review if rating is 1 or 2
  if (rating <= 2) {
    await supabase
      .from('vendors')
      .update({ is_active: false })
      .eq('id', job.vendor_id)
      .lt('rating', 2.5)
  }

  return true
}

function formatJid(phone) {
  const cleaned = phone.replace(/\D/g, '')
  if (cleaned.startsWith('0')) return `234${cleaned.slice(1)}@s.whatsapp.net`
  if (cleaned.startsWith('234')) return `${cleaned}@s.whatsapp.net`
  return `${cleaned}@s.whatsapp.net`
}
