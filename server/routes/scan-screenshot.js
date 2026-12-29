import { requireAuth, setCors } from '../lib/auth.js'
import { indiaNowParts } from '../lib/date.js'
import { validateExtractionResult } from './extract.js'

const MAX_BODY_BYTES = 14 * 1024 * 1024
const MAX_IMAGES = 5
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp'])
const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

function formatIndiaDate({ year, month, day }) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function buildVisionPrompt() {
  const currentDate = formatIndiaDate(indiaNowParts(new Date()))
  return `Inspect these payment app or bank transaction history screenshots (UPI, GPay, PhonePe, Paytm, or bank statement).
Current date: ${currentDate} (Asia/Kolkata).
Extract EVERY visible distinct transaction row into strict JSON with this exact shape:
{"transactions":[{"amount":number|null,"amountConfidence":"high|medium|low","type":"expense|income|null","title":string,"category":"${categories.join('|')}","necessity":"essential|useful|avoidable","description":string,"transactionDate":"YYYY-MM-DD or null","needsReview":boolean,"reviewReasons":string[]}]}
Rules:
- Amount is in INR rupees (NOT paise). Preserve exact decimals (e.g., 500.50 -> 500.5).
- Distinguish strictly between ₹50, ₹500, ₹5,000, and ₹500.50. Never invent or guess obscured amounts.
- Debit / "Paid to" / "-₹" = "expense". Credit / "Received from" / "+₹" = "income".
- Ignore running account balances, cashback banners, ad tiles, reference/UTR numbers, and UI chrome.
- Convert dates cleanly to YYYY-MM-DD. If year is missing, infer from current date (${currentDate}) or set transactionDate null and needsReview true if uncertain.
- If a transaction looks truncated, blurry, or ambiguous, set needsReview true and add the uncertain field name(s) ("amount", "type", "title", "date") to reviewReasons.
- Include brief payment app/counterparty details in description if visible.
- Return at most 20 transactions.
- Output ONLY valid JSON with no markdown or explanation.`
}

async function scanWithGemini(images, apiKey) {
  const parts = [
    { text: buildVisionPrompt() },
    ...images.map((img) => ({
      inlineData: { mimeType: img.mimeType, data: img.data },
    })),
  ]
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25000)
  let response
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          contents: [{ parts }],
        }),
      },
    )
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`Gemini vision request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
}

async function scanWithGroq(images, apiKey) {
  const content = [
    { type: 'text', text: buildVisionPrompt() },
    ...images.map((img) => ({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.data}` },
    })),
  ]
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25000)
  let response
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'qwen/qwen3.8-27b',
        temperature: 0,
        max_tokens: 2048,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You extract structured personal finance transactions from payment app screenshots.' },
          { role: 'user', content },
        ],
      }),
    })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`Groq vision request failed (${response.status}): ${errText.slice(0, 200)}`)
  }
  const data = await response.json()
  return JSON.parse(data.choices?.[0]?.message?.content || '{}')
}

export function normalizeScreenshotImages(input) {
  const rawList = Array.isArray(input) ? input : []
  if (!rawList.length) return { error: 'Please upload at least one screenshot.' }
  if (rawList.length > MAX_IMAGES) return { error: `Upload up to ${MAX_IMAGES} screenshots at a time.` }
  const images = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') return { error: 'Invalid screenshot payload.' }
    const rawMime = String(item.mimeType || 'image/png').split(';')[0].trim().toLowerCase()
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime
    if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
      return { error: 'Only PNG, JPEG, or WebP screenshots are supported.' }
    }
    const data = String(item.data || '').replace(/^data:[^;]+;base64,/, '').trim()
    if (!data || data.length < 100) return { error: 'One of the screenshots appears empty or unreadable.' }
    images.push({ mimeType, data })
  }
  return { images }
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Screenshots are too large. Try fewer or smaller images.' })
  }

  const normalized = normalizeScreenshotImages(req.body?.images)
  if (normalized.error) return res.status(400).json({ error: normalized.error })

  const preferGemini = (process.env.AI_PROVIDER || 'groq').toLowerCase() === 'gemini'
  const geminiKey = process.env.GEMINI_API_KEY
  const groqKey = process.env.GROQ_API_KEY
  const useGemini = Boolean(geminiKey && (preferGemini || !groqKey))
  const useGroq = Boolean(!useGemini && groqKey)

  if (!useGemini && !useGroq) {
    return res.status(503).json({
      error: 'Screenshot scanning is not configured. Add GROQ_API_KEY or GEMINI_API_KEY to your environment variables.',
    })
  }

  let providerResult
  try {
    providerResult = useGemini
      ? await scanWithGemini(normalized.images, geminiKey)
      : await scanWithGroq(normalized.images, groqKey)
  } catch (error) {
    console.error('[scan-screenshot]', error.message)
    if (error.name === 'AbortError') return res.status(504).json({ error: 'Screenshot scanning timed out. Please try again.' })
    if (error instanceof SyntaxError) return res.status(422).json({ error: 'Could not read structured transactions from that image.' })
    const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
    return res.status(502).json({
      error: isProd
        ? 'Screenshot scanning is temporarily unavailable. Please try again.'
        : `Screenshot scanning failed: ${error.message}`,
    })
  }

  let extracted
  try {
    extracted = validateExtractionResult(providerResult)
  } catch {
    return res.status(422).json({ error: 'No clear transactions were found in the screenshot. Try a sharper crop.' })
  }

  return res.status(200).json({ transactions: extracted })
}
