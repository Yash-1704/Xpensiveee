import { checkPassword, createSessionCookie, setCors } from './_lib/auth.js'

export default function handler(req, res) {
  if (setCors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!checkPassword(req.body?.password)) return res.status(401).json({ error: 'Incorrect password' })
  res.setHeader('Set-Cookie', createSessionCookie())
  return res.status(200).json({ authenticated: true })
}
