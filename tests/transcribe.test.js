import test from 'node:test'
import assert from 'node:assert/strict'
import handler, { evaluateTranscriptConfidence, normalizeAudioMimeType } from '../server/routes/transcribe.js'

async function callTranscribe({ audio = Buffer.alloc(1024, 1).toString('base64'), mimeType = 'audio/webm;codecs=opus', apiKey = 'test-groq-key', fetchImpl }) {
  const oldEnv = {
    NODE_ENV: process.env.NODE_ENV,
    APP_ACCESS_PASSWORD: process.env.APP_ACCESS_PASSWORD,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
  }
  const originalFetch = globalThis.fetch
  process.env.NODE_ENV = 'test'
  delete process.env.APP_ACCESS_PASSWORD
  if (apiKey) process.env.GROQ_API_KEY = apiKey
  else delete process.env.GROQ_API_KEY

  globalThis.fetch = fetchImpl || (async () => ({
    ok: true,
    json: async () => ({
      text: 'Spent five hundred rupees on momos',
      duration: 2.4,
      segments: [{ avg_logprob: -0.2, no_speech_prob: 0.05 }],
    }),
  }))

  const res = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    status(code) { this.statusCode = code; return this },
    json(value) { this.body = value; return this },
    end() { return this },
  }
  try {
    await handler({ method: 'POST', headers: {}, body: { audio, mimeType } }, res)
    return res
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('normalizes audio mime types including codec parameters', () => {
  assert.deepEqual(normalizeAudioMimeType('audio/webm;codecs=opus'), { mimeType: 'audio/webm', extension: 'webm' })
  assert.deepEqual(normalizeAudioMimeType('audio/mp4'), { mimeType: 'audio/mp4', extension: 'mp4' })
  assert.equal(normalizeAudioMimeType('application/json'), null)
})

test('flags low-confidence and silent Whisper segments accurately', () => {
  const clean = evaluateTranscriptConfidence({
    text: 'Paid 500 for dinner',
    segments: [{ avg_logprob: -0.18, no_speech_prob: 0.04 }],
  })
  assert.equal(clean.lowConfidence, false)

  const low = evaluateTranscriptConfidence({
    text: 'Paid fifty or five hundred',
    segments: [{ avg_logprob: -1.35, no_speech_prob: 0.2 }],
  })
  assert.equal(low.lowConfidence, true)
  assert.match(low.confidenceReason, /low/i)

  const silent = evaluateTranscriptConfidence({
    text: 'uh',
    segments: [{ avg_logprob: -0.9, no_speech_prob: 0.88 }],
  })
  assert.equal(silent.transcript, '')
})

test('transcribe API returns transcript from Groq Whisper', async () => {
  let seenUrl = ''
  const res = await callTranscribe({
    fetchImpl: async (url) => {
      seenUrl = url
      return {
        ok: true,
        json: async () => ({
          text: 'Paanch sau rupaye momos pe kharch kiye',
          duration: 3.1,
          segments: [{ avg_logprob: -0.22, no_speech_prob: 0.03 }],
        }),
      }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.match(seenUrl, /api\.groq\.com\/openai\/v1\/audio\/transcriptions/)
  assert.equal(res.body.transcript, 'Paanch sau rupaye momos pe kharch kiye')
  assert.equal(res.body.lowConfidence, false)
})

test('transcribe API fails clearly when GROQ_API_KEY is missing', async () => {
  const res = await callTranscribe({ apiKey: '' })
  assert.equal(res.statusCode, 503)
  assert.match(res.body.error, /GROQ_API_KEY/)
})

test('transcribe API rejects unsupported format and tiny silent audio', async () => {
  const badMime = await callTranscribe({ mimeType: 'text/plain' })
  assert.equal(badMime.statusCode, 400)

  const tooShort = await callTranscribe({ audio: Buffer.alloc(32, 0).toString('base64') })
  assert.equal(tooShort.statusCode, 400)
  assert.match(tooShort.body.error, /too short|silent/i)
})
