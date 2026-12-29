import test from 'node:test'
import assert from 'node:assert/strict'
import {
  rupeesToPaise,
  validateTransaction,
  escapeRegex,
} from '../server/lib/validation.js'

test('converts rupees to paise exactly', () => {
  assert.equal(rupeesToPaise('120.50'), 12050)
  assert.equal(rupeesToPaise('1'), 100)
  assert.equal(rupeesToPaise('1.01'), 101)
  assert.equal(rupeesToPaise('1.001'), null)
})

test('validates transaction fields', () => {
  const base = {
    amountPaise: 12050,
    type: 'expense',
    title: 'Lunch',
    category: 'Food & Dining',
    description: 'Lunch with friends',
    transactionDate: '2026-12-28',
  }
  assert.equal(validateTransaction(base), null)
  assert.match(validateTransaction({ ...base, amountPaise: 0 }), /positive amount/)
  assert.match(validateTransaction({ ...base, category: '$where' }), /Category/)
  assert.match(validateTransaction({ ...base, transactionDate: '2026-02-30' }), /invalid/)
  assert.match(validateTransaction({ ...base, title: '' }), /Title/)
})

test('escapes regular-expression operators', () => {
  assert.equal(escapeRegex('coffee.*[test]'), 'coffee\\.\\*\\[test\\]')
})
