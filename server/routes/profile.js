import { ObjectId } from 'mongodb'
import { getDb } from '../lib/mongo.js'
import { hashPassword, requireAuth, setCors, verifyPassword } from '../lib/auth.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res) || !req.userId) return
  if (req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const users = (await getDb()).collection('users')
  const userId = new ObjectId(req.userId)
  const user = await users.findOne({ _id: userId })
  if (!user) return res.status(401).json({ error: 'Personal profile not found.' })
  const action = req.body?.action
  if (action === 'profile') {
    const displayName = String(req.body?.name || '').trim()
    const email = String(req.body?.email || '').trim().toLowerCase()
    if (displayName.length < 2 || displayName.length > 48) return res.status(400).json({ error: 'Name must be between 2 and 48 characters.' })
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return res.status(400).json({ error: 'Enter a valid email address or leave it blank.' })
    await users.updateOne({ _id: userId }, { $set: { displayName, email, updatedAt: new Date() } })
    return res.status(200).json({ userName: displayName, email })
  }
  if (action === 'password') {
    const currentPassword = String(req.body?.currentPassword || '')
    const newPassword = String(req.body?.newPassword || '')
    if (newPassword.length < 4 || newPassword.length > 256) return res.status(400).json({ error: 'New password must be at least 4 characters.' })
    if (!(await verifyPassword(currentPassword, user.passwordHash))) return res.status(401).json({ error: 'Current password is incorrect.' })
    await users.updateOne({ _id: userId }, { $set: { passwordHash: await hashPassword(newPassword), updatedAt: new Date() } })
    return res.status(200).json({ updated: true })
  }
  return res.status(400).json({ error: 'Choose a profile update or password change.' })
}
