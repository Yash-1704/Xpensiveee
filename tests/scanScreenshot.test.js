import test from 'node:test'
import assert from 'node:assert/strict'
import handler, { normalizeScreenshotImages } from '../server/routes/scan-screenshot.js'

async function callScan({ images, provider = 'groq', groqKey = 'test-groq-key', geminiKey = '', fetchImpl }) {
  const oldEnv = {
    NODE_ENV: process.env.NODE_ENV,
    APP_ACCESS_PASSWORD: process.env.APP_ACCESS_PASSWORD,
    AI_PROVIDER: process.env.AI_PROVIDER,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  }
  const originalFetch = globalThis.fetch
  process.env.NODE_ENV = 'test'
  process.env.AI_PROVIDER = provider
  delete process.env.APP_ACCESS_PASSWORD
  if (groqKey) process.env.GROQ_API_KEY = groqKey
  else delete process.env.GROQ_API_KEY
  if (geminiKey) process.env.GEMINI_API_KEY = geminiKey
  else delete process.env.GEMINI_API_KEY

  globalThis.fetch = fetchImpl || (async () => ({
    ok: true,
    json: async () => ({
      choices: [{
        message: {
          content: JSON.stringify({
            transactions: [
              { amount: 249, type: 'expense', title: 'Swiggy', category: 'Food & Dining', description: 'UPI', transactionDate: '2026-12-28' },
              { amount: 1500, type: 'income', title: 'Rahul', category: 'Other', description: 'GPay', transactionDate: '2026-12-29' },
            ],
          }),
        },
      }],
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
    await handler({ method: 'POST', headers: {}, body: { images } }, res)
    return res
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const sampleImage = { mimeType: 'image/png', data: `data:image/png;base64,${'A'.repeat(200)}` }

test('normalizes screenshot images and rejects unsupported types', () => {
  const ok = normalizeScreenshotImages([sampleImage])
  assert.equal(ok.images.length, 1)
  assert.equal(ok.images[0].mimeType, 'image/png')
  assert.equal(ok.images[0].data.startsWith('data:'), false)

  const bad = normalizeScreenshotImages([{ mimeType: 'application/pdf', data: 'A'.repeat(200) }])
  assert.match(bad.error, /PNG, JPEG, or WebP/i)

  const empty = normalizeScreenshotImages([])
  assert.match(empty.error, /at least one/i)
})

test('scan-screenshot extracts multiple transactions using Groq vision', async () => {
  let seenUrl = ''
  let seenModel = ''
  const res = await callScan({
    images: [sampleImage],
    fetchImpl: async (url, options) => {
      seenUrl = url
      seenModel = JSON.parse(options.body).model
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                transactions: [
                  { amount: 249.5, type: 'expense', title: 'Swiggy', category: 'Food & Dining', transactionDate: '2026-12-28' },
                  { amount: 1500, type: 'income', title: 'Rahul', category: 'Other', transactionDate: '2026-12-29' },
                ],
              }),
            },
          }],
        }),
      }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.match(seenUrl, /api\.groq\.com/)
  assert.equal(seenModel, 'qwen/qwen3.8-27b')
  assert.equal(res.body.transactions.length, 2)
  assert.equal(res.body.transactions[0].amount, 249.5)
  assert.equal(res.body.transactions[1].type, 'income')
})

test('scan-screenshot returns 503 when neither API key is configured', async () => {
  const res = await callScan({ images: [sampleImage], groqKey: '', geminiKey: '' })
  assert.equal(res.statusCode, 503)
  assert.match(res.body.error, /GROQ_API_KEY|GEMINI_API_KEY/)
})
