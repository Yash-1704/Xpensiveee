import { requireAuth, setCors } from '../lib/auth.js'

const MAX_BODY_BYTES = 10 * 1024 * 1024
const ALLOWED_MIME_EXTENSIONS = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
}

const WHISPER_PROMPT = [
  'Personal finance voice log in Indian English and Hinglish.',
  'Amounts in INR rupees and paise: ₹50, ₹500, ₹500.50, ₹5,000, ₹1,250.75.',
  'Indian number expressions: sau, paanch sau, dedh sau, dhai sau, hazaar, do hazaar, pachaas, lakh, fifty, five hundred, five thousand.',
  'Common words: spent, paid, received, salary, UPI, GPay, PhonePe, Paytm, cash, card, momos, chai, auto, cab, metro, Swiggy, Zomato, groceries, petrol, rent, bills.',
].join(' ')

export function normalizeAudioMimeType(raw) {
  const base = String(raw || '').split(';')[0].trim().toLowerCase()
  if (!base || !ALLOWED_MIME_EXTENSIONS[base]) return null
  return { mimeType: base, extension: ALLOWED_MIME_EXTENSIONS[base] }
}

export function evaluateTranscriptConfidence(data) {
  const text = String(data?.text || '').trim()
  if (!text) return { transcript: '', lowConfidence: true, confidenceReason: 'No speech detected in the recording.' }

  const segments = Array.isArray(data?.segments) ? data.segments : []
  if (!segments.length) return { transcript: text, lowConfidence: false, confidenceReason: '' }

  const avgNoSpeech = segments.reduce((sum, seg) => sum + (Number(seg?.no_speech_prob) || 0), 0) / segments.length
  const worstLogProb = Math.min(...segments.map((seg) => (Number.isFinite(Number(seg?.avg_logprob)) ? Number(seg.avg_logprob) : 0)))

  if (avgNoSpeech >= 0.75) {
    return { transcript: '', lowConfidence: true, confidenceReason: 'Audio sounded mostly silent. Hold the mic and speak clearly.' }
  }
  if (worstLogProb < -1.0 || avgNoSpeech >= 0.5) {
    return {
      transcript: text,
      lowConfidence: true,
      confidenceReason: 'Transcription confidence is low. Please verify the spoken words and amounts.',
    }
  }
  return { transcript: text, lowConfidence: false, confidenceReason: '' }
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > MAX_BODY_BYTES) return res.status(413).json({ error: 'Audio recording is too large. Keep clips under 60 seconds.' })

  const audioBase64 = String(req.body?.audio || '').trim()
  if (!audioBase64) return res.status(400).json({ error: 'Audio recording is required' })
  if (audioBase64.length > MAX_BODY_BYTES) return res.status(413).json({ error: 'Audio recording is too large. Keep clips under 60 seconds.' })

  const mimeInfo = normalizeAudioMimeType(req.body?.mimeType || 'audio/webm')
  if (!mimeInfo) return res.status(400).json({ error: 'Unsupported audio format' })

  let buffer
  try {
    buffer = Buffer.from(audioBase64, 'base64')
  } catch {
    return res.status(400).json({ error: 'Audio recording could not be decoded' })
  }
  if (!buffer.length || buffer.length < 400) {
    return res.status(400).json({ error: 'Recording was too short or silent. Hold the mic and try again.' })
  }

  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) {
    return res.status(503).json({
      error: 'Voice transcription is not configured. Add GROQ_API_KEY to your environment variables.',
    })
  }

  const form = new FormData()
  form.append('file', new Blob([buffer], { type: mimeInfo.mimeType }), `recording.${mimeInfo.extension}`)
  form.append('model', 'whisper-large-v3-turbo')
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  form.append('prompt', WHISPER_PROMPT)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)
  let response
  try {
    response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: controller.signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') return res.status(504).json({ error: 'Transcription timed out. Please try again.' })
    return res.status(502).json({ error: 'Could not reach the transcription service. Please try again.' })
  } finally {
    clearTimeout(timeout)
  }

  if (!response.ok) {
    return res.status(502).json({ error: 'Voice transcription is temporarily unavailable. Please try again.' })
  }

  let data
  try {
    data = await response.json()
  } catch {
    return res.status(502).json({ error: 'Transcription service returned an unreadable response.' })
  }

  const evaluated = evaluateTranscriptConfidence(data)
  if (!evaluated.transcript) {
    return res.status(422).json({ error: evaluated.confidenceReason || 'No speech detected in the recording.' })
  }

  return res.status(200).json({
    transcript: evaluated.transcript,
    lowConfidence: evaluated.lowConfidence,
    confidenceReason: evaluated.confidenceReason,
    duration: Number.isFinite(Number(data?.duration)) ? Number(data.duration) : null,
  })
}
