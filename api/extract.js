import { requireAuth, setCors } from './_lib/auth.js'
import { indiaNowParts } from './_lib/date.js'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

function suggestNecessity(value) {
  const text = `${value.title || ''} ${value.description || ''} ${value.category || ''}`.toLowerCase()
  if (/craving|impulse|random|unnecessary|late[- ]night|dessert|snack|loot|shopping spree|fun ride/.test(text)) return 'avoidable'
  if (/grocery|groceries|staple|rent|bill|utility|medicine|medical|pharmacy|metro|commut|school fee|prescription/.test(text) || ['Bills', 'Health'].includes(value.category)) return 'essential'
  return ['essential', 'useful', 'avoidable'].includes(value.necessity) ? value.necessity : 'useful'
}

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
    necessity: suggestNecessity({ ...value, category }),
    description: String(value.description || '').trim(),
    transactionDate,
    dateConfidence,
  }
}

function normalizeExtractedTransaction(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid extraction response')
  const amountValue = Number(value.amount)
  const amount = Number.isFinite(amountValue) && amountValue > 0 && amountValue <= 1_000_000_000
    ? amountValue
    : null
  const type = ['expense', 'income'].includes(value.type) ? value.type : null
  const title = typeof value.title === 'string' && value.title.trim().length <= 120 ? value.title.trim() : ''
  const category = categories.includes(value.category) ? value.category : 'Other'
  const candidateDate = typeof value.transactionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.transactionDate)
    ? new Date(`${value.transactionDate}T00:00:00.000Z`)
    : null
  const transactionDate = candidateDate && !Number.isNaN(candidateDate.getTime())
    && candidateDate.toISOString().slice(0, 10) === value.transactionDate ? value.transactionDate : null
  const description = typeof value.description === 'string' && value.description.length <= 500 ? value.description.trim() : ''
  const reviewReasons = Array.isArray(value.reviewReasons)
    ? value.reviewReasons.filter((reason) => typeof reason === 'string' && reason.length <= 40)
    : []
  if (amount == null && !reviewReasons.includes('amount')) reviewReasons.push('amount')
  if (!type && !reviewReasons.includes('type')) reviewReasons.push('type')
  if (!title && !reviewReasons.includes('title')) reviewReasons.push('title')
  if (!transactionDate && !reviewReasons.includes('date')) reviewReasons.push('date')
  if (typeof value.description === 'string' && value.description.length > 500 && !reviewReasons.includes('description')) reviewReasons.push('description')
  if (value.amountConfidence && value.amountConfidence !== 'high' && !reviewReasons.includes('amount')) reviewReasons.push('amount')
  if (value.needsReview && !reviewReasons.length) reviewReasons.push('review')
  return {
    amount,
    type,
    title,
    category,
    necessity: suggestNecessity({ ...value, category }),
    description,
    transactionDate,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
  }
}

export function validateExtractionResult(value) {
  const transactions = Array.isArray(value?.transactions)
    ? value.transactions
    : Array.isArray(value) ? value : [value]
  if (!transactions.length || transactions.length > 100) throw new Error('Extraction must contain between one and one hundred transactions')
  const normalized = transactions.map(normalizeExtractedTransaction)
  const seen = new Set()
  return normalized.filter((transaction) => {
    const fingerprint = JSON.stringify([
      transaction.amount, transaction.type, transaction.title.toLocaleLowerCase(),
      transaction.category, transaction.description.toLocaleLowerCase(), transaction.transactionDate,
    ])
    if (seen.has(fingerprint)) return false
    seen.add(fingerprint)
    return true
  })
}

function prompt(text) {
  const currentDate = formatIndiaDate(indiaNowParts(new Date()))
  return `Extract every distinct personal finance transaction in this complete speech transcript: "${text}"
Current date: ${currentDate} (Asia/Kolkata).
Return only valid JSON with this exact shape:
{"transactions":[{"amount":number|null,"amountConfidence":"high|medium|low","type":"expense|income|null","title":string,"category":"${categories.join('|')}","necessity":"essential|useful|avoidable","description":string,"transactionDate":"YYYY-MM-DD or null","needsReview":boolean,"reviewReasons":string[]}]}
Rules:
- Amount is in INR rupees (NOT paise). Preserve exact decimals (e.g., 500.50 stays 500.5, never round or truncate).
- NEVER silently change, round, rescale, or invent a monetary amount. Distinguish strictly between 50, 500, 5000, and 500.50.
- Understand Indian English and Hinglish number expressions accurately:
  "pachaas" = 50, "sau" / "ek sau" = 100, "dedh sau" = 150, "dhai sau" = 250,
  "paanch sau" / "five hundred" = 500, "saade paanch sau" = 550, "hazaar" / "ek hazaar" = 1000,
  "one thousand five hundred" / "dedh hazaar" = 1500, "do hazaar" = 2000, "paanch hazaar" = 5000, "ek lakh" = 100000.
- Carefully distinguish transaction amounts from dates (e.g., "25th December"), quantities (e.g., "2 plates", "3 tickets", "4 coffees"), times, or unrelated numbers.
- If an amount is ambiguous, could be misheard, or has unclear association with an item, set amountConfidence to "low" or "medium", set needsReview true, and include "amount" in reviewReasons.
- Return one transaction object for each distinct purchase, expense, or income. Never combine separate items into one total.
- Associate amounts and dates with the descriptions they refer to, even when the transcript mentions descriptions first and amounts later. Use names and explicit references in the full transcript to make those associations.
- For phrases like "another 300", make a separate transaction and associate the amount with the immediately described item.
- Include multiple items on the same date separately.
- Extract EVERY distinct transaction present in the text (do not skip or truncate items).
- Infer expense or income from wording.
- Reference timezone is Asia/Kolkata.
- Resolve relative dates and named dates using the current date above. If a month and day are spoken without a year, use the most contextually likely year and set needsReview true if uncertain.
- Return transactionDate null and set needsReview true when the date is uncertain or missing.
- Use one of the listed categories; choose Other if unclear.
- Suggest necessity as essential for unavoidable needs (groceries, bills, medicine, commute), useful for worthwhile optional spending, or avoidable for impulse and unnecessary spending.
- If a payment method is explicitly spoken, include it in the description because the transaction schema has no separate payment-method field.
- Do not invent a missing amount, type, title, or date. Return null for a missing amount or type, an empty title if missing, and set needsReview true.
- Keep description concise.
- If category is unclear, use Other.
- Output no markdown or explanation.`
}

async function groq(text) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25000)
  let response
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    signal: controller.signal,
    body: JSON.stringify({
      model: 'openai/gpt-oss-120b',
      temperature: 0,
      max_tokens: 8192,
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
  const timeout = setTimeout(() => controller.abort(), 25000)
  let response
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: controller.signal,
    body: JSON.stringify({
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json',
      },
      contents: [{ parts: [{ text: prompt(text) }] }],
    }),
    })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`Gemini request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
}

export function splitExtractionChunks(text, chunkSize = 15) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length <= chunkSize) return [text]
  const chunks = []
  for (let i = 0; i < lines.length; i += chunkSize) {
    chunks.push(lines.slice(i, i + chunkSize).join('\n'))
  }
  return chunks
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
  if (contentLength > 64 * 1024) return res.status(413).json({ error: 'Request is too large' })
  const text = String(req.body?.text || '').trim()
  if (!text) return res.status(400).json({ error: 'Text is required' })
  if (text.length > 12000) return res.status(400).json({ error: 'Text is too long' })
  const provider = (process.env.AI_PROVIDER || 'groq').toLowerCase()
  if (!['groq', 'gemini'].includes(provider)) return res.status(503).json({ error: 'AI extraction is not configured' })
  const apiKey = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY
  if (!apiKey) return res.status(503).json({ error: 'AI extraction is not configured. Contact your administrator.' })

  const chunks = splitExtractionChunks(text, 15)
  const callProvider = provider === 'gemini' ? gemini : groq
  let mergedRaw
  try {
    const chunkResults = await Promise.all(chunks.map((chunk) => callProvider(chunk)))
    const combined = []
    for (const result of chunkResults) {
      const list = Array.isArray(result?.transactions)
        ? result.transactions
        : Array.isArray(result) ? result : [result]
      combined.push(...list)
    }
    mergedRaw = { transactions: combined }
  } catch (error) {
    if (error.name === 'AbortError') return res.status(504).json({ error: 'AI extraction timed out. Please try again.' })
    if (error instanceof SyntaxError) return res.status(422).json({ error: 'The AI returned unreadable transaction details. Please try again.' })
    return res.status(502).json({ error: 'AI extraction is temporarily unavailable. Please try again.' })
  }

  let extracted
  try {
    extracted = validateExtractionResult(mergedRaw)
  } catch {
    return res.status(422).json({ error: 'The transaction details could not be identified. Try a clearer description.' })
  }
  if (extracted.length === 1 && !extracted[0].transactionDate) {
    const resolved = resolveReliableDate(text)
    if (resolved.transactionDate) {
      extracted[0].transactionDate = resolved.transactionDate
      extracted[0].reviewReasons = extracted[0].reviewReasons.filter((reason) => reason !== 'date')
      extracted[0].needsReview = extracted[0].reviewReasons.length > 0
    }
  }
  return res.status(200).json({ transactions: extracted })
}
