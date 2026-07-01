import { supabase } from '../db/supabase.js'

// Public testimonials feed for the website. Only approved 4★+ reviews with a
// comment are shown, and only the customer's FIRST name (privacy).
export default async function reviewRoutes(fastify) {
  fastify.get('/', async (req, reply) => {
    const { data } = await supabase
      .from('reviews')
      .select('vendor_name, buyer_name, rating, comment, created_at')
      .eq('approved', true)
      .gte('rating', 4)
      .not('comment', 'is', null)
      .order('created_at', { ascending: false })
      .limit(30)

    return (data || [])
      .filter(r => (r.comment || '').trim().length >= 3)
      .map(r => ({
        name: (r.buyer_name || 'Customer').split(' ')[0],
        vendor: r.vendor_name || null,
        rating: r.rating || 5,
        comment: r.comment,
        date: r.created_at
      }))
  })
}
