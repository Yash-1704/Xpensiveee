export function createDataCache({ staleTimeMs = 30_000, now = () => Date.now() } = {}) {
  const entries = new Map()
  const inFlight = new Map()
  const listeners = new Set()

  function emit() {
    for (const listener of listeners) listener()
  }

  function get(key) {
    return entries.get(key) || null
  }

  function isFresh(key, revision = 0) {
    const entry = entries.get(key)
    if (!entry) return false
    if (entry.revision !== revision) return false
    return now() - entry.fetchedAt < staleTimeMs
  }

  function set(key, data, revision = 0) {
    entries.set(key, { data, fetchedAt: now(), revision })
    emit()
    return data
  }

  function isPending(key) {
    return inFlight.has(key)
  }

  async function fetchOnce(key, fetcher, { revision = 0, force = false } = {}) {
    if (!force && isFresh(key, revision)) {
      return entries.get(key).data
    }
    if (inFlight.has(key)) {
      return inFlight.get(key)
    }
    const promise = Promise.resolve()
      .then(fetcher)
      .then((data) => {
        entries.set(key, { data, fetchedAt: now(), revision })
        return data
      })
      .finally(() => {
        inFlight.delete(key)
        emit()
      })
    inFlight.set(key, promise)
    emit()
    return promise
  }

  function invalidateAll() {
    for (const [key, entry] of entries.entries()) {
      entries.set(key, { ...entry, revision: -1, fetchedAt: 0 })
    }
    emit()
  }

  function clear() {
    entries.clear()
    inFlight.clear()
    emit()
  }

  function subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return { get, set, isFresh, isPending, fetchOnce, invalidateAll, clear, subscribe }
}
