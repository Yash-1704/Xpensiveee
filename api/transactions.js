import { ObjectId } from 'mongodb'
import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

function parseAmountPaise(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount * 100) : NaN
}

function validate(body) {
  const amountPaise = body.amountPaise != null ? Number(body.amountPaise) : parseAmountPaise(body.amount)
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) return 'A valid positive amount is required'
  if (!['expense', 'income'].includes(body.type)) return 'Type must be expense or income'
  if (!body.title?.trim()) return 'Title is required'
  if (!categories.includes(body.category)) return 'Category is invalid'
  if (!body.transactionDate) return 'Transaction date is required'
  if (Number.isNaN(new Date(body.transactionDate).getTime())) return 'Transaction date is invalid'
  return null
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  try {
    const db = await getDb()
    const collection = db.collection('transactions')

    if (req.method === 'GET') {
      const { page = '1', limit = '30', search = '', type = '', category = '', from = '', to = '' } = req.query
      const query = {}
      if (search) query.$or = [{ title: { $regex: search, $options: 'i' } }, { description: { $regex: search, $options: 'i' } }]
      if (type) query.type = type
      if (category) query.category = category
      if (from || to) {
        query.transactionDate = {}
        if (from) query.transactionDate.$gte = new Date(from)
        if (to) query.transactionDate.$lte = new Date(`${to}T23:59:59.999Z`)
      }
      const pageNumber = Math.max(1, Number(page) || 1)
      const pageSize = Math.min(100, Math.max(1, Number(limit) || 30))
      const [items, total] = await Promise.all([
        collection.find(query).sort({ transactionDate: -1, createdAt: -1 }).skip((pageNumber - 1) * pageSize).limit(pageSize).toArray(),
        collection.countDocuments(query),
      ])
      return res.status(200).json({ items, total, page: pageNumber, pageSize })
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      const error = validate(req.body)
      if (error) return res.status(400).json({ error })
      const now = new Date()
      const update = {
        amountPaise: Number(req.body.amountPaise != null ? req.body.amountPaise : parseAmountPaise(req.body.amount)),
        type: req.body.type,
        title: req.body.title.trim(),
        category: req.body.category,
        description: String(req.body.description || '').trim(),
        transactionDate: new Date(req.body.transactionDate),
        updatedAt: now,
      }
      if (req.method === 'POST') {
        const document = { ...update, createdAt: now }
        const result = await collection.insertOne(document)
        return res.status(201).json({ ...document, _id: result.insertedId })
      }
      if (!req.query.id) return res.status(400).json({ error: 'Transaction id is required' })
      let id
      try { id = new ObjectId(req.query.id) } catch { return res.status(400).json({ error: 'Invalid transaction id' }) }
      const result = await collection.findOneAndUpdate({ _id: id }, { $set: update }, { returnDocument: 'after' })
      if (!result) return res.status(404).json({ error: 'Transaction not found' })
      return res.status(200).json(result)
    }

    if (req.method === 'DELETE') {
      if (!req.query.id) return res.status(400).json({ error: 'Transaction id is required' })
      let id
      try { id = new ObjectId(req.query.id) } catch { return res.status(400).json({ error: 'Invalid transaction id' }) }
      const result = await collection.deleteOne({ _id: id })
      if (!result.deletedCount) return res.status(404).json({ error: 'Transaction not found' })
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
