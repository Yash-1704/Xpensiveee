import test from 'node:test'
import assert from 'node:assert/strict'
import { validateExtraction, resolveReliableDate } from '../api/extract.js'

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
