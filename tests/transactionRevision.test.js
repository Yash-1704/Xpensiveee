import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransactionRevision } from '../src/transactionRevision.js'

test('transaction revision notifies all mounted financial views after a confirmed change', () => {
  const revision = createTransactionRevision()
  const updates = { dashboard: 0, history: 0, analytics: 0 }
  const unsubscribers = Object.keys(updates).map((view) => revision.subscribe(() => { updates[view] += 1 }))

  assert.equal(revision.getSnapshot(), 0)
  revision.invalidate()
  assert.equal(revision.getSnapshot(), 1)
  assert.deepEqual(updates, { dashboard: 1, history: 1, analytics: 1 })

  unsubscribers[0]()
  revision.invalidate()
  assert.equal(revision.getSnapshot(), 2)
  assert.deepEqual(updates, { dashboard: 1, history: 2, analytics: 2 })
})
