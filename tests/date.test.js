import test from 'node:test'
import assert from 'node:assert/strict'
import { indiaNowParts, indiaStartUtc, nextMonthUtc, previousMonthParts } from '../server/lib/date.js'

test('calculates India date parts across UTC year boundaries', () => {
  assert.deepEqual(indiaNowParts(new Date('2026-12-31T20:00:00.000Z')), { year: 2027, month: 1, day: 1 })
})

test('calculates India month boundaries and year transitions', () => {
  assert.equal(indiaStartUtc(2026, 1).toISOString(), '2025-12-31T18:30:00.000Z')
  assert.equal(nextMonthUtc(2026, 12).toISOString(), '2026-12-31T18:30:00.000Z')
  assert.deepEqual(previousMonthParts(2026, 1), { year: 2025, month: 12 })
})
