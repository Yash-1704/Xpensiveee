import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeOwesSummary,
  computePersonBalance,
  findMatchingPerson,
  normalizePersonName,
  validateExtractedOwes,
  validateOwePayload,
} from '../server/lib/owes.js'

test('normalizes person names case-insensitively without duplicates', () => {
  assert.equal(normalizePersonName('  Shreyas  '), 'shreyas')
  assert.equal(normalizePersonName('shreyas'), 'shreyas')
  assert.equal(normalizePersonName('SHREYAS   K'), 'shreyas k')

  const people = [{ _id: 'p1', name: 'Shreyas', normalizedName: 'shreyas' }]
  assert.equal(findMatchingPerson('shreyas', people)?._id, 'p1')
  assert.equal(findMatchingPerson('  SHREYAS ', people)?._id, 'p1')
  assert.equal(findMatchingPerson('Rahul', people), null)
})

test('computes per-person net balance matching prompt example', () => {
  const balance = computePersonBalance([
    { direction: 'i_owe', amountPaise: 7000, settled: false },
    { direction: 'they_owe', amountPaise: 9000, settled: false },
  ])
  assert.equal(balance.iOwePaise, 7000)
  assert.equal(balance.theyOwePaise, 9000)
  assert.equal(balance.netPaise, 2000)
  assert.equal(balance.status, 'owed_to_you')
  assert.equal(balance.openCount, 2)
})

test('excludes settled entries from net balance and overall summary', () => {
  const people = [
    { _id: 'p1', name: 'Shreyas', normalizedName: 'shreyas' },
    { _id: 'p2', name: 'Rahul', normalizedName: 'rahul' },
  ]
  const owes = [
    { personId: 'p1', direction: 'they_owe', amountPaise: 15000, settled: false },
    { personId: 'p1', direction: 'i_owe', amountPaise: 5000, settled: false },
    { personId: 'p2', direction: 'i_owe', amountPaise: 4000, settled: false },
    { personId: 'p2', direction: 'they_owe', amountPaise: 50000, settled: true },
  ]
  const summary = computeOwesSummary(people, owes)
  assert.equal(summary.totalOwedToYouPaise, 10000)
  assert.equal(summary.totalYouOwePaise, 4000)
  assert.equal(summary.netPaise, 6000)
  assert.equal(summary.people[0].name, 'Shreyas')
  assert.equal(summary.people[0].netPaise, 10000)
  assert.equal(summary.people[1].name, 'Rahul')
  assert.equal(summary.people[1].netPaise, -4000)
})

test('validates multi-IOU voice extraction and snaps to existing contacts', () => {
  const existing = [{ _id: 'p1', name: 'Shreyas', normalizedName: 'shreyas' }]
  const parsed = validateExtractedOwes({
    owes: [
      { direction: 'they_owe', personName: 'shreyas', amount: 150, note: 'Split dinner', date: '2026-12-29' },
      { direction: 'i_owe', personName: 'Rahul', amount: 40, note: 'Split dinner', date: '2026-12-29' },
      { direction: null, personName: '', amount: null, note: '' },
    ],
  }, existing)

  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].personId, 'p1')
  assert.equal(parsed[0].personName, 'Shreyas')
  assert.equal(parsed[0].isExistingPerson, true)
  assert.equal(parsed[0].amount, 150)

  assert.equal(parsed[1].personId, null)
  assert.equal(parsed[1].isExistingPerson, false)
  assert.equal(parsed[1].amount, 40)

  assert.equal(parsed[2].needsReview, true)
  assert.deepEqual(parsed[2].reviewReasons, ['direction', 'amount', 'person'])
})

test('validates owe payloads cleanly', () => {
  assert.equal(validateOwePayload({ direction: 'i_owe', personName: 'Shreyas', amount: 70, date: '2026-12-29' }), '')
  assert.match(validateOwePayload({ direction: 'invalid', personName: 'Shreyas', amount: 70 }), /direction|owe/i)
  assert.match(validateOwePayload({ direction: 'i_owe', personName: '', amount: 70 }), /person/i)
  assert.match(validateOwePayload({ direction: 'i_owe', personName: 'Shreyas', amount: 0 }), /amount/i)
})
