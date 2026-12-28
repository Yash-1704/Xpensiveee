import crypto from 'node:crypto'

export function setCors(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*')
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return true
  }
  return false
}

function sign(value) {
  const secret = process.env.APP_ACCESS_PASSWORD || 'development-only'
  return crypto.createHmac('sha256', secret).update(value).digest('base64url')
}

export function createSessionCookie() {
  const value = `${Date.now()}:${sign('xpensivee-session')}`
  return `xpensivee_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}

export function requireAuth(req, res) {
  if (!process.env.APP_ACCESS_PASSWORD) return true
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)xpensivee_session=([^;]+)/)
  if (!match) {
    res.status(401).json({ error: 'Please sign in' })
    return false
  }
  const value = decodeURIComponent(match[1])
  const [, signature] = value.split(':')
  if (signature !== sign('xpensivee-session')) {
    res.status(401).json({ error: 'Session expired' })
    return false
  }
  return true
}

export function checkPassword(password) {
  const configured = process.env.APP_ACCESS_PASSWORD
  if (!configured) return true
  const submitted = Buffer.from(String(password || ''))
  const expected = Buffer.from(configured)
  if (submitted.length !== expected.length) return false
  return crypto.timingSafeEqual(submitted, expected)
}
