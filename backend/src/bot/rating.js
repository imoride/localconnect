import { supabase } from '../db/supabase.js'
import { sendMessage, sendButtons } from './whatsapp.js'

export async function askBuyerToRate(buyer, job) {
  await sendButtons(buyer.phone,
    `How was your experience with the vendor?\n\nPlease rate the service:`,
    [
      { id: `rate_5_${job.id}`, title: 'Excellent' },
      { id: `rate_3_${job.id}`, title: 'Okay' },
      { id: `rate_1_${job.id}`, title: 'Bad' },
    ]
  )
}

export async function handleRating(phone, buttonId) {
  const match = buttonId.match(/^rate_(\d)_([a-f0-9-]{36})$/)
  if (!match) return false

  const rating = parseInt(match[1])
  const jobId  = match[2]

  const { data: job } = await supabase
    .from('jobs')
    .select('*, vendors(*)')
    .eq('id', jobId)
    .single()

  if (!job) return false

  await supabase.from('jobs').update({ buyer_rating: rating }).eq('id', jobId)

  const { data: allRatings } = await supabase
    .from('jobs')
    .select('buyer_rating')
    .eq('vendor_id', job.vendor_id)
    .not('buyer_rating', 'is', null)

  if (allRatings?.length) {
    const avg = allRatings.reduce((s, r) => s + r.buyer_rating, 0) / allRatings.length
    await supabase
      .from('vendors')
      .update({ rating: Math.round(avg * 100) / 100, total_reviews: allRatings.length })
      .eq('id', job.vendor_id)
  }

  const messages = {
    5: `Thank you! Excellent rating submitted. Your feedback helps other clients find great vendors.`,
    4: `Thank you for your rating! Great to hear it went well.`,
    3: `Thank you for your feedback. We will keep improving!`,
    2: `Sorry to hear it wasn't great. We will use this to improve vendor quality.`,
    1: `We are sorry about your experience. This vendor's profile has been flagged for review.`
  }

  await sendMessage(phone, messages[rating] || messages[3])

  if (rating <= 2) {
    await supabase
      .from('vendors')
      .update({ is_active: false })
      .eq('id', job.vendor_id)
      .lt('rating', 2.5)
  }

  return true
}
