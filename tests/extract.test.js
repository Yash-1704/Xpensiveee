import test from 'node:test'
import assert from 'node:assert/strict'
import handler, { validateExtraction, validateExtractionResult, resolveReliableDate } from '../server/routes/extract.js'

async function callHandler({ text = 'Yesterday I spent 250 rupees on dinner at Domino’s using UPI.', provider = 'groq', apiKey = 'test-provider-key', fetchImpl }) {
  const oldEnv = {
    NODE_ENV: process.env.NODE_ENV,
    APP_ACCESS_PASSWORD: process.env.APP_ACCESS_PASSWORD,
    AI_PROVIDER: process.env.AI_PROVIDER,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  }
  const originalFetch = globalThis.fetch
  Object.assign(process.env, { NODE_ENV: 'test', AI_PROVIDER: provider })
  delete process.env.APP_ACCESS_PASSWORD
  delete process.env.GROQ_API_KEY
  delete process.env.GEMINI_API_KEY
  if (apiKey) process.env[provider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY'] = apiKey
  globalThis.fetch = fetchImpl || (async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({
      amount: 250, type: 'expense', title: 'Dinner', category: 'Food & Dining',
      description: 'Domino’s · UPI', transactionDate: null, dateConfidence: 'none',
    }) } }] }),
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
    await handler({ method: 'POST', headers: {}, body: { text } }, res)
    return res
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('accepts and validates a complete AI extraction', () => {
  const result = validateExtraction({
    amount: 120,
    type: 'expense',
    title: 'Lunch',
    category: 'Food & Dining',
    description: 'Lunch with friends',
    transactionDate: '2026-12-28',
    dateConfidence: 'high',
  })
  assert.equal(result.amount, 120)
  assert.equal(result.transactionDate, '2026-12-28')
})

test('rejects invalid AI amounts and types', () => {
  assert.throws(() => validateExtraction({
    amount: 0, type: 'expense', title: 'Lunch', category: 'Food & Dining',
  }), /amount/)
  assert.throws(() => validateExtraction({
    amount: 10, type: 'refund', title: 'Lunch', category: 'Food & Dining',
  }), /type/)
})

test('does not invent a date for uncertain text', () => {
  assert.deepEqual(resolveReliableDate('Paid for groceries'), {
    transactionDate: null,
    dateConfidence: 'none',
  })
})

test('extract API returns validated transaction fields from provider output', async () => {
  let providerRequest
  const res = await callHandler({ fetchImpl: async (url, options) => {
    providerRequest = { url, options }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({
        amount: 250, type: 'expense', title: 'Dinner', category: 'Food & Dining',
        description: 'Domino’s · UPI', transactionDate: '2026-12-27', dateConfidence: 'high',
      }) } }] }),
    }
  } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.transactions[0].amount, 250)
  assert.equal(res.body.transactions[0].category, 'Food & Dining')
  assert.match(providerRequest.url, /api\.groq\.com/)
  assert.equal(providerRequest.options.method, 'POST')
  assert.equal(JSON.parse(providerRequest.options.body).model, 'openai/gpt-oss-120b')
  assert.match(providerRequest.options.body, /Associate amounts and dates with the descriptions/i)
  assert.match(providerRequest.options.body, /payment method is explicitly spoken/)
})

test('extract API rejects empty transcription without calling a provider', async () => {
  let called = false
  const res = await callHandler({ text: ' ', fetchImpl: async () => { called = true } })
  assert.equal(res.statusCode, 400)
  assert.equal(called, false)
})

test('extract API gives a safe error when the provider is not configured', async () => {
  const res = await callHandler({ apiKey: '', fetchImpl: async () => assert.fail('provider must not be called') })
  assert.equal(res.statusCode, 503)
  assert.match(res.body.error, /not configured/i)
})

test('extract API reports provider failure without exposing provider details', async () => {
  const res = await callHandler({ fetchImpl: async () => ({ ok: false, status: 401 }) })
  assert.equal(res.statusCode, 502)
  assert.match(res.body.error, /temporarily unavailable/i)
  assert.doesNotMatch(res.body.error, /401|test-provider-key|stack/i)
})

test('extract API reports malformed AI output as an extraction error', async () => {
  const res = await callHandler({ fetchImpl: async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'not valid json' } }] }),
  }) })
  assert.equal(res.statusCode, 422)
  assert.match(res.body.error, /unreadable transaction details/i)
})

test('validates separate transactions and flags missing fields for review', () => {
  const rows = validateExtractionResult({ transactions: [
    { amount: 500, type: 'expense', title: 'Momos', category: 'Food & Dining', transactionDate: '2026-12-25' },
    { amount: 600, type: 'expense', title: 'Party', category: 'Entertainment', transactionDate: '2026-12-26' },
    { amount: null, type: null, title: '', category: 'Other', transactionDate: null },
  ] })
  assert.equal(rows.length, 3)
  assert.equal(rows[0].amount, 500)
  assert.equal(rows[0].transactionDate, '2026-12-25')
  assert.equal(rows[1].amount, 600)
  assert.equal(rows[1].transactionDate, '2026-12-26')
  assert.equal(rows[2].needsReview, true)
  assert.deepEqual(rows[2].reviewReasons, ['amount', 'type', 'title', 'date'])
})

test('deduplicates exact duplicate transactions without merging distinct items', () => {
  const rows = validateExtractionResult({ transactions: [
    { amount: 100, type: 'expense', title: 'Coffee', category: 'Food & Dining', transactionDate: '2026-12-28' },
    { amount: 100, type: 'expense', title: 'Coffee', category: 'Food & Dining', transactionDate: '2026-12-28' },
    { amount: 100, type: 'expense', title: 'Tea', category: 'Food & Dining', transactionDate: '2026-12-28' },
  ] })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].title, 'Tea')
})

test('keeps same-day expenses and mixed income/expense records separate', () => {
  const rows = validateExtractionResult({ transactions: [
    { amount: 200, type: 'expense', title: 'Breakfast', transactionDate: '2026-12-28' },
    { amount: 150, type: 'expense', title: 'Lunch', transactionDate: '2026-12-28' },
    { amount: 5000, type: 'income', title: 'Payment', category: 'Other', transactionDate: '2026-12-28' },
    { amount: 800, type: 'expense', title: 'Groceries', category: 'Food & Dining', transactionDate: '2026-12-28' },
  ] })
  assert.equal(rows.length, 4)
  assert.deepEqual(rows.map(({ amount, type, title }) => ({ amount, type, title })), [
    { amount: 200, type: 'expense', title: 'Breakfast' },
    { amount: 150, type: 'expense', title: 'Lunch' },
    { amount: 5000, type: 'income', title: 'Payment' },
    { amount: 800, type: 'expense', title: 'Groceries' },
  ])
  assert.ok(rows.every((row) => row.transactionDate === '2026-12-28'))
})

test('extract API returns multiple separately associated transactions', async () => {
  const res = await callHandler({
    text: 'I ate momos on 25th December and went to a party on 26th December. Momos cost 500 rupees and the party was 600 rupees.',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ transactions: [
        { amount: 500, type: 'expense', title: 'Momos', category: 'Food & Dining', transactionDate: '2026-12-25' },
        { amount: 600, type: 'expense', title: 'Party', category: 'Entertainment', transactionDate: '2026-12-26' },
      ] }) } }] }),
    }),
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body.transactions.map(({ title, amount, transactionDate }) => ({ title, amount, transactionDate })), [
    { title: 'Momos', amount: 500, transactionDate: '2026-12-25' },
    { title: 'Party', amount: 600, transactionDate: '2026-12-26' },
  ])
})

test('extract API gives a timeout response when the provider stalls', async () => {
  const res = await callHandler({ fetchImpl: async () => {
    const error = new Error('abort')
    error.name = 'AbortError'
    throw error
  } })
  assert.equal(res.statusCode, 504)
  assert.match(res.body.error, /timed out/i)
})
