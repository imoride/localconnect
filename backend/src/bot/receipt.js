import PDFDocument from 'pdfkit'
import axios from 'axios'
import { supabase } from '../db/supabase.js'
import { sendMessage, sendButtons, sendDocument } from './whatsapp.js'

const NAIRA = n => '₦' + Number(n || 0).toLocaleString('en-NG')

// Public page where anyone can confirm a receipt is genuine.
const VERIFY_URL = (process.env.REGISTRATION_URL || 'https://localconnect-registration.onrender.com') + '/verify.html'

// Random anti-forgery code (no ambiguous characters)
function randomCode(len = 5) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

// ── ENTRY: vendor types RECEIPT / INVOICE ───────────────────────────────────────
// Only registered vendors can issue receipts. Returns true if it handled the msg.
export async function startReceiptFlow(phone, sessions, docType = 'RECEIPT') {
  const variants = phoneVariants(phone)
  const { data: vendor } = await supabase
    .from('vendors').select('id, full_name, phone').in('phone', variants).maybeSingle()

  if (!vendor) {
    await sendMessage(phone,
      `Receipts are for registered vendors. If you offer a service, register first — type *MENU* and tap *Register as Vendor*.`)
    return
  }

  sessions.set(phone, {
    step: 'receipt_customer',
    name: sessions.get(phone)?.name,
    data: { receipt: { docType, vendorId: vendor.id, vendorName: vendor.full_name, vendorPhone: vendor.phone, items: [] } }
  })
  await sendMessage(phone,
    `Let's create a *${docType === 'INVOICE' ? 'INVOICE' : 'RECEIPT'}*.\n\nWho is it for? Type your *customer's name*.\n\n(Type *CANCEL* anytime to stop.)`)
}

// ── STEP HANDLERS ────────────────────────────────────────────────────────────────
export async function handleReceiptCustomer(phone, text, session, sessions) {
  if (!text || text.length < 2) {
    await sendMessage(phone, `Please type the customer's name (at least 2 characters).`)
    return
  }
  session.data.receipt.customer = text.slice(0, 60)
  sessions.set(phone, { ...session, step: 'receipt_items' })
  await sendMessage(phone,
    `Got it. Now list what you sold or did — *one item per line*, like:\n\n*Hair styling - 1 - 5000*\n*Hair cream - 2 - 1500*\n\n(Format: _name - quantity - price_)\n\nSend them, then type *DONE* when finished.`)
}

export async function handleReceiptItems(phone, text, session, sessions) {
  const r = session.data.receipt
  if (text.trim().toLowerCase() === 'done') {
    if (!r.items.length) {
      await sendMessage(phone, `Please add at least one item first (e.g. *Service - 1 - 5000*), then type *DONE*.`)
      return
    }
    sessions.set(phone, { ...session, step: 'receipt_discount' })
    const subtotal = r.items.reduce((s, i) => s + i.amount, 0)
    await sendMessage(phone,
      `Subtotal so far: *${NAIRA(subtotal)}*\n\nAny discount? Type the amount in naira (e.g. *500*), or type *NONE*.`)
    return
  }

  // Parse possibly several lines at once
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  let added = 0
  for (const line of lines) {
    const parsed = parseItemLine(line)
    if (parsed) { r.items.push(parsed); added++ }
  }
  sessions.set(phone, session)

  if (!added) {
    await sendMessage(phone,
      `I couldn't read that. Use the format *name - quantity - price*, e.g. *Catering - 1 - 20000*.\n\nOr type *DONE* if you've finished.`)
    return
  }
  const subtotal = r.items.reduce((s, i) => s + i.amount, 0)
  await sendMessage(phone,
    `Added ✅ (${r.items.length} item${r.items.length > 1 ? 's' : ''}). Running total: *${NAIRA(subtotal)}*.\n\nAdd more, or type *DONE*.`)
}

export async function handleReceiptDiscount(phone, text, session, sessions) {
  const r = session.data.receipt
  let discount = 0
  if (text.trim().toLowerCase() !== 'none') {
    discount = Number(String(text).replace(/[^\d.]/g, '')) || 0
  }
  r.discount = discount
  sessions.set(phone, { ...session, step: 'receipt_type' })
  await sendButtons(phone,
    `Is this a *RECEIPT* (already paid) or an *INVOICE* (still to be paid)?`,
    [
      { id: 'rc_receipt', title: 'Receipt (paid)' },
      { id: 'rc_invoice', title: 'Invoice (to pay)' },
    ])
}

export async function handleReceiptType(phone, rowId, session, sessions) {
  const r = session.data.receipt
  r.docType = rowId === 'rc_invoice' ? 'INVOICE' : 'RECEIPT'
  sessions.set(phone, { step: 'idle', name: session.name })
  await sendMessage(phone, `Creating your ${r.docType.toLowerCase()}… one moment. ⏳`)
  try {
    await finalizeReceipt(phone, r)
  } catch (err) {
    console.error('Receipt error:', err.response?.data || err.message)
    await sendMessage(phone,
      `Sorry, I couldn't finish the ${r.docType.toLowerCase()} just now. Please type *RECEIPT* to try again.`)
  }
}

// ── BUILD + SEND ─────────────────────────────────────────────────────────────────
async function finalizeReceipt(phone, r) {
  const subtotal = r.items.reduce((s, i) => s + i.amount, 0)
  const total = Math.max(0, subtotal - (r.discount || 0))

  // Human-friendly receipt number + a random verify code (anti-forgery)
  let receiptNo = 'LC-RC-' + Date.now().toString().slice(-5)
  const { data: noData } = await supabase.rpc('next_receipt_no')
  if (noData) receiptNo = noData
  const verifyCode = randomCode(5)
  const fullCode = `${receiptNo}-${verifyCode}`

  const note = await aiNote(r, total)

  // Save record (transaction tracking + complaint evidence + verification)
  const { data: row } = await supabase.from('receipts').insert({
    receipt_no: receiptNo, verify_code: verifyCode, vendor_id: r.vendorId, vendor_phone: r.vendorPhone,
    vendor_name: r.vendorName, customer_name: r.customer, doc_type: r.docType,
    items: r.items, subtotal, discount: r.discount || 0, total
  }).select().single()

  // Build the PDF and upload it
  const pdf = await buildPdfBuffer({ ...r, subtotal, total, receiptNo, fullCode, verifyUrl: VERIFY_URL, note })
  let pdfUrl = null
  const path = `${r.vendorPhone}/${receiptNo}.pdf`
  const { error: upErr } = await supabase.storage.from('receipts')
    .upload(path, pdf, { contentType: 'application/pdf', upsert: true })
  if (!upErr) {
    pdfUrl = supabase.storage.from('receipts').getPublicUrl(path).data?.publicUrl || null
    if (pdfUrl && row) await supabase.from('receipts').update({ pdf_url: pdfUrl }).eq('id', row.id)
  }

  // 1) Instant text version (always works, easy to forward)
  await sendMessage(phone, textReceipt({ ...r, subtotal, total, receiptNo, fullCode, verifyUrl: VERIFY_URL, note }))

  // 2) Branded PDF as a downloadable WhatsApp document
  if (pdfUrl) {
    await sendDocument(phone, pdfUrl, `${receiptNo}.pdf`,
      `Your ${r.docType.toLowerCase()} for ${r.customer}. Forward this to your customer. 📄`)
  }

  await sendMessage(phone,
    `Done! ✅ Forward the ${r.docType.toLowerCase()} above to your customer.\n\nTo make another, type *RECEIPT*. Type *MENU* for the main menu.`)
}

function textReceipt({ docType, vendorName, vendorPhone, customer, items, subtotal, discount, total, fullCode, verifyUrl, note }) {
  const lines = items.map(i => `• ${i.name} ×${i.qty} — ${NAIRA(i.amount)}`).join('\n')
  return `*${docType === 'INVOICE' ? 'INVOICE' : 'RECEIPT'}*  ${fullCode}\n` +
    `${new Date().toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}\n\n` +
    `*${vendorName}*\n${vendorPhone}\n\n` +
    `Billed to: *${customer}*\n` +
    `——————————————\n${lines}\n——————————————\n` +
    `Subtotal: ${NAIRA(subtotal)}\n` +
    (discount ? `Discount: -${NAIRA(discount)}\n` : '') +
    `*TOTAL: ${NAIRA(total)}*\n\n` +
    (note ? `_${note}_\n\n` : '') +
    `✅ Verify this is genuine: ${verifyUrl}\nCode: ${fullCode}\n\n` +
    `Powered by LocalConnect`
}

function buildPdfBuffer(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 })
    const chunks = []
    doc.on('data', c => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const { docType, vendorName, vendorPhone, customer, items, subtotal, discount, total, receiptNo, fullCode, verifyUrl, note } = data
    const accent = '#16213e', blue = '#4361ee'
    const left = 50, right = 545

    // Faint diagonal watermark across the whole page (anti-forgery)
    doc.save()
    doc.rotate(-32, { origin: [297, 421] })
    doc.fontSize(46).font('Helvetica-Bold').fillColor('#1e50c8').opacity(0.06)
    for (let wy = -120; wy < 1000; wy += 120) {
      for (let wx = -150; wx < 720; wx += 250) {
        doc.text('LocalConnect', wx, wy, { lineBreak: false })
      }
    }
    doc.opacity(1).restore()
    doc.fillColor('#111827')

    // Header band
    doc.rect(0, 0, 595, 90).fill(accent)
    doc.fill('#ffffff').fontSize(22).font('Helvetica-Bold').text('LocalConnect', left, 30)
    doc.fontSize(10).font('Helvetica').fill('#cbd5e1').text('Trusted local services', left, 58)
    doc.fontSize(20).font('Helvetica-Bold').fill('#ffffff')
      .text(docType === 'INVOICE' ? 'INVOICE' : 'RECEIPT', 0, 34, { align: 'right', width: right })

    doc.fill('#111827')
    // Meta
    let y = 115
    doc.fontSize(10).font('Helvetica').fill('#6b7280')
      .text(`No: ${fullCode || receiptNo}`, left, y)
      .text(new Date().toLocaleString('en-NG', { dateStyle: 'long', timeStyle: 'short' }), left, y + 14)

    // Vendor / customer
    y = 160
    doc.fontSize(11).fill('#111827').font('Helvetica-Bold').text('From', left, y)
    doc.font('Helvetica').fill('#374151').text(vendorName || '', left, y + 16).text(vendorPhone || '', left, y + 31)
    doc.font('Helvetica-Bold').fill('#111827').text('Billed to', 320, y)
    doc.font('Helvetica').fill('#374151').text(customer || '', 320, y + 16)

    // Table header
    y = 225
    doc.rect(left, y, right - left, 24).fill('#f1f5f9')
    doc.fill('#475569').fontSize(10).font('Helvetica-Bold')
      .text('DESCRIPTION', left + 10, y + 7)
      .text('QTY', 350, y + 7, { width: 50, align: 'right' })
      .text('AMOUNT', 430, y + 7, { width: right - 430 - 10, align: 'right' })

    // Rows
    y += 30
    doc.font('Helvetica').fontSize(10).fill('#111827')
    for (const i of items) {
      doc.text(i.name, left + 10, y, { width: 320 })
      doc.text(String(i.qty), 350, y, { width: 50, align: 'right' })
      doc.text(NAIRA(i.amount), 430, y, { width: right - 430 - 10, align: 'right' })
      y += 22
      if (y > 720) { doc.addPage(); y = 60 }
    }

    // Totals
    y += 6
    doc.moveTo(left, y).lineTo(right, y).strokeColor('#e5e7eb').stroke()
    y += 12
    const totalRow = (label, val, bold) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 13 : 11)
        .fill(bold ? blue : '#374151')
        .text(label, 320, y, { width: 110, align: 'right' })
        .text(val, 430, y, { width: right - 430 - 10, align: 'right' })
      y += bold ? 24 : 18
    }
    totalRow('Subtotal', NAIRA(subtotal))
    if (discount) totalRow('Discount', '-' + NAIRA(discount))
    totalRow('TOTAL', NAIRA(total), true)

    if (note) {
      y += 10
      doc.font('Helvetica-Oblique').fontSize(10).fill('#6b7280').text(note, left, y, { width: right - left })
    }

    // Verification line + footer
    doc.font('Helvetica-Bold').fontSize(9).fill('#16a34a')
      .text(`Verify this receipt is genuine at ${verifyUrl || ''}   Code: ${fullCode || receiptNo}`, left, 758, { width: right - left, align: 'center' })
    doc.font('Helvetica').fontSize(9).fill('#9ca3af')
      .text('Powered by LocalConnect — keep this document for your records.', left, 776, { width: right - left, align: 'center' })

    doc.end()
  })
}

// ── HELPERS ──────────────────────────────────────────────────────────────────────
function parseItemLine(line) {
  // "name - qty - price"  (also tolerates commas / "x" / "@")
  const parts = line.split(/\s*[-–|]\s*/)
  if (parts.length >= 3) {
    const name = parts[0].trim()
    const qty = Math.max(1, parseInt(String(parts[1]).replace(/[^\d]/g, '')) || 1)
    const price = Number(String(parts[2]).replace(/[^\d.]/g, '')) || 0
    if (name && price > 0) return { name: name.slice(0, 50), qty, price, amount: qty * price }
  }
  // "name qty price" fallback (last two numbers)
  const nums = line.match(/[\d.]+/g)
  if (nums && nums.length >= 2) {
    const price = Number(nums[nums.length - 1])
    const qty = Math.max(1, parseInt(nums[nums.length - 2]) || 1)
    const name = line.replace(/[\d.]+/g, '').replace(/[-–|x@]/gi, ' ').trim()
    if (name && price > 0) return { name: name.slice(0, 50), qty, price, amount: qty * price }
  }
  // "name price" (qty 1)
  if (nums && nums.length === 1) {
    const price = Number(nums[0])
    const name = line.replace(/[\d.]+/g, '').replace(/[-–|x@]/gi, ' ').trim()
    if (name && price > 0) return { name: name.slice(0, 50), qty: 1, price, amount: price }
  }
  return null
}

async function aiNote(r, total) {
  const fallback = `Thank you ${r.customer || ''} for your patronage. We appreciate your business.`.replace(/\s+/g, ' ').trim()
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return fallback
  try {
    const summary = (r.items || []).map(i => `${i.qty} x ${i.name}`).join(', ')
    const { data } = await axios.post('https://api.anthropic.com/v1/messages', {
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 120,
      messages: [{
        role: 'user',
        content: `Write a short warm professional thank-you note (max 2 sentences, under 35 words, no greeting line, no signature) for a Nigerian small business "${r.vendorName}" issuing a ${r.docType.toLowerCase()} to "${r.customer}". Items: ${summary}. Total ${NAIRA(total)}. Return only the note.`
      }]
    }, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, timeout: 12000 })
    return data?.content?.[0]?.text?.trim() || fallback
  } catch {
    return fallback
  }
}

function phoneVariants(p) {
  const n = String(p).replace(/\D/g, '')
  const out = new Set([n])
  if (n.startsWith('234')) out.add('0' + n.slice(3))
  if (n.startsWith('0')) out.add('234' + n.slice(1))
  return [...out]
}
