import { checkPassword, createSessionCookie, productionAuthConfigured, requireAuth, setCors } from './_lib/auth.js'

export default function handler(req, res) {
  if (setCors(req, res)) return
  if (req.method === 'GET') {
    if (!process.env.APP_ACCESS_PASSWORD) {
      if (!productionAuthConfigured()) return res.status(503).json({ error: 'Server authentication is not configured' })
      return res.status(200).json({ authenticated: true, developmentMode: true })
    }
    return requireAuth(req, res)
      ? res.status(200).json({ authenticated: true })
      : undefined
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!checkPassword(req.body?.password)) return res.status(401).json({ error: 'Incorrect password' })
  res.setHeader('Set-Cookie', createSessionCookie())
  return res.status(200).json({ authenticated: true })
}
