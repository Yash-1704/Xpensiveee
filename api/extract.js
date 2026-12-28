import { requireAuth, setCors } from './_lib/auth.js'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

function validateExtraction(value) {
  if (!value || typeof value !== 'object') throw new Error('Invalid extraction response')
  if (!Number.isFinite(Number(value.amount)) || Number(value.amount) <= 0) throw new Error('Extracted amount is invalid')
  if (!['expense', 'income'].includes(value.type)) throw new Error('Extracted type is invalid')
  if (!String(value.title || '').trim()) throw new Error('Extracted title is invalid')
  const category = categories.includes(value.category) ? value.category : 'Other'
  return {
    amount: Number(value.amount),
    type: value.type,
    title: String(value.title).trim(),
    category,
    description: String(value.description || '').trim(),
  }
}

function prompt(text) {
  return `Extract one personal finance transaction from this text: "${text}"
Return only valid JSON with this exact shape:
{"amount":number,"type":"expense|income","title":string,"category":"${categories.join('|')}","description":string}
Rules:
- Amount is in INR rupees, not paise.
- Infer expense or income from wording.
- Use one of the listed categories; choose Other if unclear.
- Do not invent missing amount, type, title, or date.
- Keep description concise.
- If category is unclear, use Other.
- Output no markdown or explanation.`
}

async function groq(text) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: 'You extract structured expense and income transactions.' }, { role: 'user', content: prompt(text) }],
    }),
  })
  if (!response.ok) throw new Error(`Groq request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.choices?.[0]?.message?.content || '{}')
}

async function gemini(text) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ generationConfig: { temperature: 0, responseMimeType: 'application/json' }, contents: [{ parts: [{ text: prompt(text) }] }] }),
  })
  if (!response.ok) throw new Error(`Gemini request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const text = String(req.body?.text || '').trim()
  if (!text) return res.status(400).json({ error: 'Text is required' })
  const provider = (process.env.AI_PROVIDER || 'groq').toLowerCase()
  try {
    if (provider === 'gemini') {
      if (!process.env.GEMINI_API_KEY) throw new Error('Gemini API key is not configured')
      return res.status(200).json(validateExtraction(await gemini(text)))
    }
    if (!process.env.GROQ_API_KEY) throw new Error('Groq API key is not configured')
    return res.status(200).json(validateExtraction(await groq(text)))
  } catch (error) {
    console.error(error)
    return res.status(502).json({ error: error.message || 'AI extraction is unavailable' })
  }
}
