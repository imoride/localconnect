import { supabase } from '../db/supabase.js'

// Public receipt verification. Anyone can confirm a LocalConnect receipt is
// genuine by its code (e.g. LC-RC-00042-7K9X3). A forged receipt won't match.
export default async function receiptRoutes(fastify) {
  fastify.get('/verify', async (req, reply) => {
    const code = String(req.query.code || '').trim().toUpperCase()
    if (!code) return { valid: false, error: 'No code provided' }

    // The code is the receipt number plus a "-<verify code>" suffix.
    const idx = code.lastIndexOf('-')
    const receiptNo = idx > 0 ? code.slice(0, idx) : code
    const verifyCode = idx > 0 ? code.slice(idx + 1) : ''

    const { data } = await supabase
      .from('receipts')
      .select('receipt_no, verify_code, vendor_name, vendor_phone, customer_name, doc_type, total, created_at')
      .eq('receipt_no', receiptNo)
      .maybeSingle()

    if (!data) return { valid: false }
    // If the record has a verify code, it must match exactly.
    if (data.verify_code && data.verify_code.toUpperCase() !== verifyCode) return { valid: false }

    return {
      valid: true,
      receipt_no: data.receipt_no,
      vendor: data.vendor_name,
      vendor_phone: data.vendor_phone,
      customer: data.customer_name,
      type: data.doc_type,
      total: Number(data.total || 0),
      date: data.created_at
    }
  })
}
