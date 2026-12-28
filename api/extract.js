import { requireAuth, setCors } from './_lib/auth.js'
import { indiaNowParts } from './_lib/date.js'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

export function validateExtraction(value) {
  if (!value || typeof value !== 'object') throw new Error('Invalid extraction response')
  if (!Number.isFinite(Number(value.amount)) || Number(value.amount) <= 0) throw new Error('Extracted amount is invalid')
  if (!['expense', 'income'].includes(value.type)) throw new Error('Extracted type is invalid')
  if (!String(value.title || '').trim()) throw new Error('Extracted title is invalid')
  if (String(value.title).trim().length > 120) throw new Error('Extracted title is too long')
  if (Number(value.amount) > 1_000_000_000) throw new Error('Extracted amount is too large')
  const category = categories.includes(value.category) ? value.category : 'Other'
  let transactionDate
  if (typeof value.transactionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.transactionDate)) {
    const date = new Date(`${value.transactionDate}T00:00:00.000Z`)
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value.transactionDate) {
      transactionDate = value.transactionDate
    }
  }
  const dateConfidence = ['high', 'medium'].includes(value.dateConfidence) && transactionDate ? value.dateConfidence : 'none'
  return {
    amount: Number(value.amount),
    type: value.type,
    title: String(value.title).trim(),
    category,
    description: String(value.description || '').trim(),
    transactionDate,
    dateConfidence,
  }
}

function prompt(text) {
  return `Extract one personal finance transaction from this text: "${text}"
Return only valid JSON with this exact shape:
{"amount":number,"type":"expense|income","title":string,"category":"${categories.join('|')}","description":string,"transactionDate":"YYYY-MM-DD or null","dateConfidence":"high|medium|none"}
Rules:
- Amount is in INR rupees, not paise.
- Infer expense or income from wording.
- Reference timezone is Asia/Kolkata.
- Resolve today, yesterday, first of month, and named weekdays when reliable.
- Return transactionDate null and dateConfidence none when uncertain.
- Use one of the listed categories; choose Other if unclear.
- If a payment method is explicitly spoken, include it in the description because the transaction schema has no separate payment-method field.
- Do not invent missing amount, type, title, or date.
- Keep description concise.
- If category is unclear, use Other.
- Output no markdown or explanation.`
}

async function groq(text) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  let response
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    signal: controller.signal,
    body: JSON.stringify({
      model: 'openai/gpt-oss-120b',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: 'You extract structured expense and income transactions.' }, { role: 'user', content: prompt(text) }],
    }),
    })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`Groq request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.choices?.[0]?.message?.content || '{}')
}

async function gemini(text) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  let response
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: controller.signal,
    body: JSON.stringify({ generationConfig: { temperature: 0, responseMimeType: 'application/json' }, contents: [{ parts: [{ text: prompt(text) }] }] }),
    })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`Gemini request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
}

function formatIndiaDate({ year, month, day }) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function resolveReliableDate(text) {
  const nowParts = indiaNowParts(new Date())
  const lower = text.toLowerCase()
  if (/\btoday\b/.test(lower)) return { transactionDate: formatIndiaDate(nowParts), dateConfidence: 'high' }
  if (/\byesterday\b/.test(lower)) {
    const yesterday = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day - 1))
    return {
      transactionDate: formatIndiaDate({ year: yesterday.getUTCFullYear(), month: yesterday.getUTCMonth() + 1, day: yesterday.getUTCDate() }),
      dateConfidence: 'high',
    }
  }
  if (/\b(first|1st)\s+(of\s+(this\s+)?month|of\s+the\s+month)\b/.test(lower)) {
    return { transactionDate: formatIndiaDate({ year: nowParts.year, month: nowParts.month, day: 1 }), dateConfidence: 'high' }
  }
  return { transactionDate: null, dateConfidence: 'none' }
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > 16 * 1024) return res.status(413).json({ error: 'Request is too large' })
  const text = String(req.body?.text || '').trim()
  if (!text) return res.status(400).json({ error: 'Text is required' })
  if (text.length > 2000) return res.status(400).json({ error: 'Text is too long' })
  const provider = (process.env.AI_PROVIDER || 'groq').toLowerCase()
  if (!['groq', 'gemini'].includes(provider)) return res.status(503).json({ error: 'AI extraction is not configured' })
  const apiKey = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY
  if (!apiKey) return res.status(503).json({ error: 'AI extraction is not configured. Contact your administrator.' })

  let providerResult
  try {
    providerResult = provider === 'gemini' ? await gemini(text) : await groq(text)
  } catch (error) {
    if (error.name === 'AbortError') return res.status(504).json({ error: 'AI extraction timed out. Please try again.' })
    if (error instanceof SyntaxError) return res.status(422).json({ error: 'The AI returned unreadable transaction details. Please try again.' })
    return res.status(502).json({ error: 'AI extraction is temporarily unavailable. Please try again.' })
  }

  let extracted
  try {
    extracted = validateExtraction(providerResult)
  } catch {
    return res.status(422).json({ error: 'The transaction details could not be identified. Add a clear amount and description, then try again.' })
  }
  if (!extracted.transactionDate || extracted.dateConfidence === 'none') {
    const resolved = resolveReliableDate(text)
    extracted.transactionDate = resolved.transactionDate
    extracted.dateConfidence = resolved.dateConfidence
  }
  return res.status(200).json(extracted)
}
