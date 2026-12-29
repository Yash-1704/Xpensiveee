import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkPassword,
  clearSessionCookie,
  createSessionCookie,
  hashPassword,
  requireAuth,
  setCors,
  verifyPassword,
} from '../server/lib/auth.js'

test('password comparison and missing password behavior', () => {
  process.env.APP_ACCESS_PASSWORD = 'private-test-password'
  assert.equal(checkPassword('private-test-password'), true)
  assert.equal(checkPassword('wrong-password'), false)
})

test('creates signed, expiring session and rejects missing session', () => {
  process.env.APP_ACCESS_PASSWORD = 'private-test-password'
  process.env.NODE_ENV = 'test'
  const cookie = createSessionCookie()
  assert.match(cookie, /^xpensivee_session=/)
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Max-Age=86400/)

  const req = { headers: {}, method: 'GET' }
  let status
  const res = {
    setHeader() {},
    status(code) { status = code; return this },
    json() { return this },
  }
  assert.equal(requireAuth(req, res), false)
  assert.equal(status, 401)
  assert.match(clearSessionCookie(), /Max-Age=0/)
})

test('allows comma-separated CORS origins and echoes the request origin with credentials', () => {
  const previous = process.env.APP_ALLOWED_ORIGIN
  process.env.APP_ALLOWED_ORIGIN = 'https://xpensivee.example, https://localhost'
  try {
    for (const origin of ['https://xpensivee.example', 'https://localhost']) {
      const headers = {}
      let status
      const res = {
        setHeader(name, value) { headers[name] = value },
        status(code) { status = code; return this },
        end() { return this },
        json() { return this },
      }
      assert.equal(setCors({ headers: { origin, host: 'api.vercel.app' }, method: 'OPTIONS' }, res), true)
      assert.equal(status, 204)
      assert.equal(headers['Access-Control-Allow-Origin'], origin)
      assert.equal(headers['Access-Control-Allow-Credentials'], 'true')
      assert.notEqual(headers['Access-Control-Allow-Origin'], '*')
    }
  } finally {
    if (previous === undefined) delete process.env.APP_ALLOWED_ORIGIN
    else process.env.APP_ALLOWED_ORIGIN = previous
  }
})

test('cross-site session and clearing cookies are secure, HttpOnly, and host-only', () => {
  const previous = {
    crossSite: process.env.APP_CROSS_SITE_COOKIE,
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
  }
  process.env.APP_CROSS_SITE_COOKIE = 'true'
  delete process.env.NODE_ENV
  delete process.env.VERCEL_ENV
  try {
    const cookie = createSessionCookie()
    const clearCookie = clearSessionCookie()
    for (const value of [cookie, clearCookie]) {
      assert.match(value, /SameSite=None/)
      assert.match(value, /Secure/)
      assert.match(value, /HttpOnly/)
      assert.doesNotMatch(value, /(?:^|;)\s*Domain=/i)
    }
  } finally {
    if (previous.crossSite === undefined) delete process.env.APP_CROSS_SITE_COOKIE
    else process.env.APP_CROSS_SITE_COOKIE = previous.crossSite
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous.nodeEnv
    if (previous.vercelEnv === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previous.vercelEnv
  }
})

test('accepts the freshly created session and rejects tampering', () => {
  process.env.APP_ACCESS_PASSWORD = 'private-test-password'
  process.env.NODE_ENV = 'test'
  const cookie = createSessionCookie()
  const encoded = cookie.match(/^xpensivee_session=([^;]+)/)[1]
  const validReq = { headers: { cookie: `xpensivee_session=${encoded}` }, method: 'GET' }
  const res = { setHeader() {}, status() { return this }, json() { return this } }
  assert.equal(requireAuth(validReq, res), true)

  const tampered = `${encoded.slice(0, -1)}${encoded.endsWith('A') ? 'B' : 'A'}`
  assert.equal(requireAuth({ headers: { cookie: `xpensivee_session=${tampered}` }, method: 'GET' }, res), false)
})

test('fails closed when password is missing in production', () => {
  delete process.env.APP_ACCESS_PASSWORD
  process.env.NODE_ENV = 'production'
  process.env.VERCEL_ENV = 'production'
  const req = { headers: {}, method: 'GET' }
  let status
  const res = {
    setHeader() {},
    status(code) { status = code; return this },
    json() { return this },
  }
  assert.equal(requireAuth(req, res), false)
  assert.equal(status, 503)
  delete process.env.NODE_ENV
  delete process.env.VERCEL_ENV
})

test('hashes and verifies short personal passwords without storing plaintext', async () => {
  const hash = await hashPassword('1234')
  assert.notEqual(hash, '1234')
  assert.match(hash, /^scrypt:/)
  assert.equal(await verifyPassword('1234', hash), true)
  assert.equal(await verifyPassword('4321', hash), false)
})
