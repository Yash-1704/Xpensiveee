export function createTransactionRevision() {
  let revision = 0
  const listeners = new Set()

  return {
    getSnapshot: () => revision,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    invalidate() {
      revision += 1
      listeners.forEach((listener) => listener())
      return revision
    },
  }
}
