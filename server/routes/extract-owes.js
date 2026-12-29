import { requireAuth, setCors } from '../lib/auth.js'
import { indiaNowParts } from '../lib/date.js'
import { validateExtractedOwes } from '../lib/owes.js'

function formatIndiaDate({ year, month, day }) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function buildOwesPrompt(text, existingPeople = []) {
  const currentDate = formatIndiaDate(indiaNowParts(new Date()))
  const peopleList = existingPeople
    .map((p) => (typeof p === 'string' ? p : p?.name))
    .filter(Boolean)
    .slice(0, 100)
  return `Extract every distinct personal IOU / "who owes whom" entry from this transcript: "${text}"
Current date: ${currentDate} (Asia/Kolkata).
Known people in user's contacts: ${peopleList.length ? JSON.stringify(peopleList) : '[]'}.
Return ONLY valid JSON with this exact shape:
{"owes":[{"direction":"i_owe|they_owe|null","personName":string,"amount":number|null,"note":string,"date":"YYYY-MM-DD or null","needsReview":boolean,"reviewReasons":string[]}]}
Rules:
- "i_owe" means the speaker owes money to the person (e.g., "I owe 70 to Shreyas", "borrowed 200 from Rahul", "Shreyas paid for me 150").
- "they_owe" means the person owes money to the speaker (e.g., "Shreyas owes me 90", "lent 500 to Aman", "lending money to Suresh 50", "gave Suresh 50", "I paid for Rahul 120").
- Match personName to one of the known people above (case-insensitively) if it clearly refers to the same person, preserving their exact spelling.
- Amount is in INR rupees (NOT paise). Preserve exact decimals (e.g. 70.50 -> 70.5). NEVER round or invent an amount.
- Handle Indian English and Hinglish expressions: "paanch sau" = 500, "sau" = 100, "dedh sau" = 150, "dhai sau" = 250, "hazaar" = 1000, "pachaas" = 50.
- Split multi-person sentences into separate objects (e.g. "Split dinner, Shreyas owes me 150 and I owe Rahul 40" -> 2 entries).
- If direction, amount, or personName is missing or ambiguous, return null (or empty string for personName), set needsReview true, and add the field name to reviewReasons.
- Use current date (${currentDate}) if implied as today, or resolve relative dates ("yesterday"). Return null for uncertain dates.
- Keep note concise (e.g. "snacks", "split dinner").
- Output no markdown or explanation.`
}

async function callGroq(prompt, apiKey) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  let response
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You extract structured personal IOU / owes entries between friends.' },
          { role: 'user', content: prompt },
        ],
      }),
    })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`Groq request failed (${response.status})`)
  const data = await response.json()
  return JSON.parse(data.choices?.[0]?.message?.content || '{}')
}

async function callGemini(prompt, apiKey) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  let response
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        contents: [{ parts: [{ text: prompt }] }],
      }),
    })
  } finally {
    clearTimeout(timeout)
  }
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
  if (text.length > 2000) return res.status(400).json({ error: 'Text is too long' })

  const existingPeople = Array.isArray(req.body?.existingPeople) ? req.body.existingPeople : []
  const provider = (process.env.AI_PROVIDER || 'groq').toLowerCase()
  const apiKey = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY
  if (!apiKey) return res.status(503).json({ error: 'AI extraction is not configured.' })

  let providerResult
  try {
    const prompt = buildOwesPrompt(text, existingPeople)
    providerResult = provider === 'gemini' ? await callGemini(prompt, apiKey) : await callGroq(prompt, apiKey)
  } catch (error) {
    if (error.name === 'AbortError') return res.status(504).json({ error: 'IOU extraction timed out. Please try again.' })
    if (error instanceof SyntaxError) return res.status(422).json({ error: 'Could not read structured IOUs from that description.' })
    return res.status(502).json({ error: 'IOU extraction is temporarily unavailable.' })
  }

  let owes
  try {
    owes = validateExtractedOwes(providerResult, existingPeople)
  } catch {
    return res.status(422).json({ error: 'No clear IOUs could be identified. Try a clearer phrase.' })
  }
  return res.status(200).json({ owes })
}
