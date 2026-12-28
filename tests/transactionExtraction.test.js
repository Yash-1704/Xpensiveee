import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyExtraction,
  createExtractionGate,
  requestExtraction,
} from '../src/transactionExtraction.js'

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
  assert.equal(extracted.title, 'Dinner')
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
    description: 'Domino’s · UPI', transactionDate: '2026-12-27',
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
