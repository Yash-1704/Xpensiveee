import { Capacitor } from '@capacitor/core'

const configuredApiBase = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

export function resolveApiUrl(path) {
  const endpoint = String(path || '')
  if (/^https?:\/\//i.test(endpoint)) return endpoint
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`
  if (!Capacitor.isNativePlatform()) return normalizedPath
  if (!configuredApiBase) throw new Error('Set VITE_API_BASE_URL to your deployed API origin before building the Android app.')
  return `${configuredApiBase}${normalizedPath}`
}

export { configuredApiBase }
