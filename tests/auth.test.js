import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkPassword,
  clearSessionCookie,
  createSessionCookie,
  hashPassword,
  requireAuth,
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
