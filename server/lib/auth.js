import crypto from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(crypto.scrypt)

export function setCors(req, res) {
  setSecurityHeaders(res)
  const origin = req.headers.origin
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const allowedOrigins = String(process.env.APP_ALLOWED_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      try { return new URL(value).origin } catch { return null }
    })
    .filter(Boolean)
  let originAllowed = !origin
  if (origin) {
    try {
      const originUrl = new URL(origin)
      originAllowed =
        allowedOrigins.includes(originUrl.origin) ||
        (host && originUrl.host === host) ||
        ['localhost', '127.0.0.1'].includes(originUrl.hostname)
    } catch {
      originAllowed = false
    }
  }
  if (!originAllowed) {
    res.status(403).json({ error: 'Origin not allowed' })
    return true
  }
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return true
  }
  return false
}

export function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()')
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
}

export function productionAuthConfigured() {
  const production = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
  return !production || Boolean(process.env.APP_SESSION_SECRET || process.env.APP_ACCESS_PASSWORD)
}

function getSessionSecret() {
  return process.env.APP_SESSION_SECRET || process.env.APP_ACCESS_PASSWORD || 'development-only-session-secret'
}

function sign(payload) {
  return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url')
}

export function createSessionCookie(userId = '') {
  const issuedAt = Date.now()
  const nonce = crypto.randomBytes(24).toString('base64url')
  const payload = `${issuedAt}.${nonce}.${userId}`
  const value = `${payload}.${sign(payload)}`
  const secure = process.env.APP_CROSS_SITE_COOKIE === 'true' || process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
  const sameSite = process.env.APP_CROSS_SITE_COOKIE === 'true' ? 'None' : 'Lax'
  return `xpensivee_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${60 * 60 * 24}${secure ? '; Secure' : ''}`
}

export function clearSessionCookie() {
  const secure = process.env.APP_CROSS_SITE_COOKIE === 'true' || process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
  const sameSite = process.env.APP_CROSS_SITE_COOKIE === 'true' ? 'None' : 'Lax'
  return `xpensivee_session=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure ? '; Secure' : ''}`
}

export function requireAuth(req, res) {
  setSecurityHeaders(res)
  if (process.env.NODE_ENV === 'test' && !process.env.APP_ACCESS_PASSWORD && !process.env.APP_SESSION_SECRET) {
    req.userId = 'test-user-id'
    return true
  }
  if (!productionAuthConfigured()) {
    res.status(503).json({ error: 'Server authentication is not configured' })
    return false
  }
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)xpensivee_session=([^;]+)/)
  if (!match) {
    res.status(401).json({ error: 'Authentication required' })
    return false
  }
  let value
  try { value = decodeURIComponent(match[1]) } catch {
    res.status(401).json({ error: 'Authentication required' })
    return false
  }
  const parts = value.split('.')
  if (parts.length !== 4) {
    res.status(401).json({ error: 'Authentication required' })
    return false
  }
  const [issuedAtText, nonce, userId, signature] = parts
  const issuedAt = Number(issuedAtText)
  if (!/^\d+$/.test(issuedAtText) || !nonce || !/^[\w-]+$/.test(nonce) || !Number.isFinite(issuedAt)) {
    res.status(401).json({ error: 'Authentication required' })
    return false
  }
  if (userId && !/^[a-f\d]{24}$/i.test(userId)) {
    res.status(401).json({ error: 'Authentication required' })
    return false
  }
  const payload = `${issuedAtText}.${nonce}.${userId}`
  const expected = sign(payload)
  const signatureBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)
  const validSignature = signatureBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  const age = Date.now() - issuedAt
  if (!validSignature || age < -60_000 || age > 24 * 60 * 60 * 1000) {
    res.status(401).json({ error: 'Session invalid or expired' })
    return false
  }
  req.userId = userId || null
  return true
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const key = await scrypt(String(password), salt, 64)
  return `scrypt:${salt}:${key.toString('hex')}`
}

export async function verifyPassword(password, stored) {
  const [, salt, expectedHex] = String(stored || '').split(':')
  if (!salt || !expectedHex) return false
  const expected = Buffer.from(expectedHex, 'hex')
  const actual = await scrypt(String(password), salt, expected.length)
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
}

export function checkPassword(password) {
  if (!productionAuthConfigured()) return false
  const configured = process.env.APP_ACCESS_PASSWORD
  if (!configured) return true
  const submitted = Buffer.from(String(password || ''))
  const expected = Buffer.from(configured)
  if (submitted.length !== expected.length) return false
  return crypto.timingSafeEqual(submitted, expected)
}
