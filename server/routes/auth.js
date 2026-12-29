import { ObjectId } from 'mongodb'
import { getDb } from '../lib/mongo.js'
import { checkPassword, clearSessionCookie, createSessionCookie, hashPassword, requireAuth, setCors, verifyPassword } from '../lib/auth.js'

const PERSONAL_USERNAME = 'personal'
const isProduction = () => process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  try {
    if (req.method === 'GET') {
      if (!requireAuth(req, res)) return
      if (!req.userId) return res.status(200).json({ authenticated: false })
      const users = (await getDb()).collection('users')
      const user = await users.findOne({ _id: new ObjectId(req.userId) }, { projection: { displayName: 1, email: 1 } })
      if (!user) {
        res.setHeader('Set-Cookie', clearSessionCookie())
        return res.status(200).json({ authenticated: false })
      }
      return res.status(200).json({ authenticated: true, userId: req.userId, userName: user.displayName || 'Personal', email: user.email || '' })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const db = await getDb()
    const users = db.collection('users')
    await users.createIndex({ username: 1 }, { unique: true })
    const password = String(req.body?.password || '')
    if (password.length < 4 || password.length > 256) return res.status(400).json({ error: 'Password must be at least 4 characters.' })
    let user = await users.findOne({ username: PERSONAL_USERNAME })
    if (!user) {
      if (isProduction() && (!process.env.APP_ACCESS_PASSWORD || !checkPassword(password))) {
        return res.status(401).json({ error: 'Incorrect password.' })
      }
      const existingUsers = await users.countDocuments()
      if (existingUsers) return res.status(503).json({ error: 'Personal profile is not configured.' })
      const now = new Date()
      const result = await users.insertOne({ username: PERSONAL_USERNAME, displayName: 'Personal', email: '', passwordHash: await hashPassword(password), createdAt: now, updatedAt: now })
      user = { _id: result.insertedId, displayName: 'Personal', email: '' }
    } else if (!(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Incorrect password.' })
    }
    const userId = String(user._id)
    for (const collectionName of ['transactions', 'people', 'owes']) {
      await db.collection(collectionName).updateMany({ ownerId: { $exists: false } }, { $set: { ownerId: userId } })
    }
    res.setHeader('Set-Cookie', createSessionCookie(userId))
    return res.status(200).json({ authenticated: true, userId, userName: user.displayName || 'Personal', email: user.email || '' })
  } catch (error) {
    console.error('[auth]', error)
    return res.status(500).json({ error: 'Could not access the personal profile. Check the database connection.' })
  }
}
