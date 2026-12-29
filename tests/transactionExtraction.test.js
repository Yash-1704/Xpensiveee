import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyExtraction,
  createExtractionGate,
  createReviewDraft,
  requestExtraction,
  saveReviewBatch,
  validateReviewDraft,
} from '../src/transactionExtraction.js'
import { mergeTranscript } from '../src/holdToTalk.js'

const emptyPreview = {
  amount: '',
  type: 'expense',
  title: '',
  category: 'Food & Dining',
  description: '',
  transactionDate: '2026-12-28',
}

test('constructs the expected extraction API request from transcription text', async () => {
  let captured
  const extracted = await requestExtraction('  spent 250 rupees on dinner  ', async (path, options) => {
    captured = { path, options }
    return { json: async () => ({ amount: 250, type: 'expense', title: 'Dinner' }) }
  })
  assert.equal(captured.path, '/api/extract')
  assert.equal(captured.options.method, 'POST')
  assert.deepEqual(JSON.parse(captured.options.body), { text: 'spent 250 rupees on dinner' })
  assert.equal(extracted[0].title, 'Dinner')
})

test('does not send an empty transcription', async () => {
  let called = false
  await assert.rejects(requestExtraction('  ', async () => { called = true }), /Describe the transaction first/)
  assert.equal(called, false)
})

test('applies a complete response to the editable transaction form', () => {
  const result = applyExtraction(emptyPreview, {
    amount: 250,
    type: 'expense',
    title: 'Dinner',
    category: 'Food & Dining',
    description: 'Domino’s · UPI',
    transactionDate: '2026-12-27',
  })
  assert.equal(result.complete, true)
  assert.deepEqual(result.preview, {
    amount: '250', type: 'expense', title: 'Dinner', category: 'Food & Dining',
    necessity: 'useful', description: 'Domino’s · UPI', transactionDate: '2026-12-27',
  })
})

test('keeps partial extraction editable and reports incomplete required fields', () => {
  const result = applyExtraction(emptyPreview, { amount: 250, description: 'UPI' })
  assert.equal(result.complete, false)
  assert.equal(result.preview.amount, '250')
  assert.equal(result.preview.description, 'UPI')
  assert.equal(result.preview.title, '')
  assert.equal(result.preview.transactionDate, emptyPreview.transactionDate)
})

test('rejects an invalid extraction response and unreadable JSON', async () => {
  await assert.rejects(requestExtraction('spent 10', async () => ({ json: async () => null })), /invalid response/i)
  await assert.rejects(requestExtraction('spent 10', async () => ({ json: async () => { throw new SyntaxError('bad json') } })), /unreadable response/i)
})

test('prevents duplicate requests while an extraction is in flight', () => {
  const gate = createExtractionGate()
  assert.equal(gate.begin(), true)
  assert.equal(gate.begin(), false)
  gate.finish()
  assert.equal(gate.begin(), true)
  gate.finish()
})

test('accepts an array response for multiple transactions', async () => {
  const extracted = await requestExtraction('spent 500 on momos and 600 on a party', async () => ({
    json: async () => ({ transactions: [
      { amount: 500, type: 'expense', title: 'Momos' },
      { amount: 600, type: 'expense', title: 'Party' },
    ] }),
  }))
  assert.equal(extracted.length, 2)
  assert.deepEqual(extracted.map(({ title, amount }) => ({ title, amount })), [
    { title: 'Momos', amount: 500 }, { title: 'Party', amount: 600 },
  ])
})

test('creates editable drafts and validates required fields before batch save', () => {
  const now = new Date()
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const incomplete = createReviewDraft({ amount: 500, title: 'Momos', type: null, transactionDate: null })
  assert.equal(incomplete.type, '')
  assert.equal(incomplete.transactionDate, localToday)
  assert.equal(createReviewDraft({ transactionDate: '2026-02-30' }).transactionDate, localToday)
  assert.match(validateReviewDraft(incomplete), /choose income or expense/i)
  const ready = { ...incomplete, type: 'expense', transactionDate: '2026-12-25' }
  assert.equal(validateReviewDraft(ready), '')
})

test('batch save replaces a missing or invalid date with today as a safety net', async () => {
  const now = new Date()
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const draft = createReviewDraft({ amount: 50, type: 'expense', title: 'Tea' })
  draft.transactionDate = 'not-a-date'
  let payload
  await saveReviewBatch([draft], async (transaction) => { payload = transaction })
  assert.equal(payload.transactionDate, localToday)
})

test('merges restart transcript segments without repeating overlap words', () => {
  assert.equal(
    mergeTranscript('I spent 500 on momos', 'momos and another 300 on travelling'),
    'I spent 500 on momos and another 300 on travelling',
  )
  assert.equal(mergeTranscript('Paid 200 for lunch', 'Paid 200 for lunch'), 'Paid 200 for lunch')
})

test('batch save continues after a partial failure and retries only unsaved transactions', async () => {
  const first = { ...createReviewDraft({ amount: 500, type: 'expense', title: 'Momos', category: 'Food & Dining', transactionDate: '2026-12-25' }), saved: false }
  const second = { ...createReviewDraft({ amount: 600, type: 'expense', title: 'Party', category: 'Entertainment', transactionDate: '2026-12-26' }), saved: false }
  const invalid = createReviewDraft({ amount: 80, type: 'expense', title: '', category: 'Other', transactionDate: '2026-12-26' })
  const calls = []
  let failParty = true
  const saveOne = async (payload) => {
    calls.push(payload.title)
    if (payload.title === 'Party' && failParty) throw new Error('Temporary save failure')
  }
  const partial = await saveReviewBatch([first, second, invalid], saveOne)
  assert.deepEqual(calls, ['Momos', 'Party'])
  assert.equal(partial.drafts[0].saved, true)
  assert.match(partial.drafts[1].saveError, /Temporary save failure/)
  assert.match(partial.drafts[2].saveError, /title/i)
  assert.equal(partial.savedThisAttempt, 1)
  assert.equal(partial.remaining, 2)

  failParty = false
  const retry = await saveReviewBatch(partial.drafts, saveOne)
  assert.deepEqual(calls, ['Momos', 'Party', 'Party'])
  assert.equal(retry.drafts[0].saved, true)
  assert.equal(retry.drafts[1].saved, true)
  assert.equal(retry.drafts[2].saved, false)
  assert.equal(retry.remaining, 1)
})
