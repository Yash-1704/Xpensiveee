import { clearSessionCookie, setCors } from '../lib/auth.js'

export default function handler(req, res) {
  if (setCors(req, res)) return
  if (!['POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'POST, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  res.setHeader('Set-Cookie', clearSessionCookie())
  return res.status(200).json({ authenticated: false })
}
