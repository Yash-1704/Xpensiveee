import test from 'node:test'
import assert from 'node:assert/strict'
import { createDataCache } from '../src/dataCache.js'

test('caches fetched data and skips redundant requests while fresh', async () => {
  let time = 1000
  let calls = 0
  const cache = createDataCache({ staleTimeMs: 30_000, now: () => time })

  const fetcher = async () => { calls += 1; return { total: calls } }
  const first = await cache.fetchOnce('dashboard', fetcher, { revision: 0 })
  assert.deepEqual(first, { total: 1 })
  assert.equal(calls, 1)

  time += 5000
  const second = await cache.fetchOnce('dashboard', fetcher, { revision: 0 })
  assert.deepEqual(second, { total: 1 })
  assert.equal(calls, 1)
})

test('preserves cached data while invalidating and revalidating on mutation', async () => {
  let time = 1000
  let calls = 0
  const cache = createDataCache({ staleTimeMs: 30_000, now: () => time })
  const fetcher = async () => { calls += 1; return { balance: calls * 100 } }

  await cache.fetchOnce('dashboard', fetcher, { revision: 0 })
  cache.invalidateAll()

  // Cached value remains immediately readable (no blank screen!)
  assert.deepEqual(cache.get('dashboard').data, { balance: 100 })
  assert.equal(cache.isFresh('dashboard', 1), false)

  const updated = await cache.fetchOnce('dashboard', fetcher, { revision: 1 })
  assert.deepEqual(updated, { balance: 200 })
  assert.equal(calls, 2)
})

test('deduplicates concurrent in-flight requests for the same key', async () => {
  let calls = 0
  const cache = createDataCache({ staleTimeMs: 30_000 })
  const fetcher = async () => {
    calls += 1
    await new Promise((resolve) => setTimeout(resolve, 10))
    return { value: 'shared' }
  }
  const [a, b] = await Promise.all([
    cache.fetchOnce('analytics', fetcher, { revision: 0 }),
    cache.fetchOnce('analytics', fetcher, { revision: 0 }),
  ])
  assert.deepEqual(a, { value: 'shared' })
  assert.deepEqual(b, { value: 'shared' })
  assert.equal(calls, 1)
})
