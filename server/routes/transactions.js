import { ObjectId } from 'mongodb'
import { getDb } from '../lib/mongo.js'
import { requireAuth, setCors } from '../lib/auth.js'
import { CATEGORIES, escapeRegex, rupeesToPaise, transactionDateToUtc, validateTransaction } from '../lib/validation.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > 64 * 1024) return res.status(413).json({ error: 'Request is too large' })
  try {
    const db = await getDb()
    const collection = db.collection('transactions')

    if (req.method === 'PUT' && req.body?.action === 'group') {
      const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(String))]
      const groupTitle = String(req.body.groupTitle || '').trim()
      if (ids.length < 2 || ids.length > 100 || ids.some((id) => !ObjectId.isValid(id))) return res.status(400).json({ error: 'Choose between 2 and 100 transactions.' })
      if (!groupTitle || groupTitle.length > 80) return res.status(400).json({ error: 'Group name must be 1 to 80 characters.' })
      const groupId = new ObjectId().toHexString()
      const result = await collection.updateMany({ ownerId: req.userId, _id: { $in: ids.map((id) => new ObjectId(id)) } }, { $set: { groupId, groupTitle, updatedAt: new Date() } })
      if (result.matchedCount !== ids.length) return res.status(404).json({ error: 'One or more transactions were not found.' })
      return res.status(200).json({ groupId, groupTitle, count: result.modifiedCount })
    }

    if (req.method === 'PUT' && req.body?.action === 'ungroup') {
      const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(String))]
      if (!ids.length || ids.length > 100 || ids.some((id) => !ObjectId.isValid(id))) return res.status(400).json({ error: 'Choose valid transactions to ungroup.' })
      const result = await collection.updateMany({ ownerId: req.userId, _id: { $in: ids.map((id) => new ObjectId(id)) } }, { $unset: { groupId: '', groupTitle: '' }, $set: { updatedAt: new Date() } })
      return res.status(200).json({ count: result.modifiedCount })
    }

    if (req.method === 'GET') {
      const { page = '1', limit = '30', search = '', type = '', category = '', from = '', to = '' } = req.query
      if (!/^\d+$/.test(String(page)) || !/^\d+$/.test(String(limit))) {
        return res.status(400).json({ error: 'Invalid pagination parameters' })
      }
      if (search && String(search).length > 100) return res.status(400).json({ error: 'Search is too long' })
      if (type && !['expense', 'income'].includes(type)) return res.status(400).json({ error: 'Invalid transaction type' })
      if (category && !CATEGORIES.includes(category)) return res.status(400).json({ error: 'Invalid category' })
      const query = { ownerId: req.userId }
      if (search) {
        const safeSearch = escapeRegex(search)
        query.$or = [{ title: { $regex: safeSearch, $options: 'i' } }, { description: { $regex: safeSearch, $options: 'i' } }]
      }
      if (type) query.type = type
      if (category) query.category = category
      if (from || to) {
        const datePattern = /^\d{4}-\d{2}-\d{2}$/
        if ((from && !datePattern.test(from)) || (to && !datePattern.test(to))) {
          return res.status(400).json({ error: 'Invalid date filter' })
        }
        query.transactionDate = {}
        if (from) query.transactionDate.$gte = transactionDateToUtc(from)
        if (to) {
          const end = transactionDateToUtc(to)
          end.setUTCDate(end.getUTCDate() + 1)
          query.transactionDate.$lt = end
        }
      }
      const pageNumber = Math.max(1, Number(page) || 1)
      const pageSize = Math.min(100, Math.max(1, Number(limit) || 30))
      const [items, total] = await Promise.all([
        collection.find(query).sort({ transactionDate: -1, createdAt: -1 }).skip((pageNumber - 1) * pageSize).limit(pageSize).toArray(),
        collection.countDocuments(query),
      ])
      const monthKeys = [...new Set(items.map((item) => new Date(item.transactionDate).toISOString().slice(0, 7)))].sort()
      let monthTotals = []
      if (monthKeys.length) {
        const firstMonth = new Date(`${monthKeys[0]}-01T00:00:00.000Z`)
        const afterLastMonth = new Date(`${monthKeys[monthKeys.length - 1]}-01T00:00:00.000Z`)
        afterLastMonth.setUTCMonth(afterLastMonth.getUTCMonth() + 1)
        monthTotals = await collection.aggregate([
          { $match: { ownerId: req.userId, type: 'expense', isSettled: { $ne: true }, transactionDate: { $gte: firstMonth, $lt: afterLastMonth } } },
          { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$transactionDate', timezone: 'Asia/Kolkata' } }, amountPaise: { $sum: '$amountPaise' } } },
        ]).toArray()
      }
      return res.status(200).json({ items, total, page: pageNumber, pageSize, monthTotals: Object.fromEntries(monthTotals.map((row) => [row._id, row.amountPaise])) })
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      const error = validateTransaction(req.body)
      if (error) return res.status(400).json({ error })
      const now = new Date()
      const amountPaise = req.body.amountPaise != null
        ? Number(req.body.amountPaise)
        : rupeesToPaise(req.body.amount)
      const update = {
        amountPaise,
        type: req.body.type,
        title: req.body.title.trim(),
        category: req.body.category,
        necessity: ['essential', 'useful', 'avoidable'].includes(req.body.necessity) ? req.body.necessity : 'useful',
        description: String(req.body.description || '').trim(),
        transactionDate: transactionDateToUtc(req.body.transactionDate),
        updatedAt: now,
      }
      if (req.method === 'POST') {
        const groupId = String(req.body.groupId || '').trim()
        const groupTitle = String(req.body.groupTitle || '').trim()
        if (Boolean(groupId) !== Boolean(groupTitle) || groupId.length > 100 || groupTitle.length > 80) {
          return res.status(400).json({ error: 'Invalid transaction group.' })
        }
        const linkedOweId = req.body.linkedOweId == null ? '' : String(req.body.linkedOweId)
        if (linkedOweId && !ObjectId.isValid(linkedOweId)) return res.status(400).json({ error: 'Invalid linked IOU.' })
        if (linkedOweId && !(await db.collection('owes').findOne({ _id: new ObjectId(linkedOweId), ownerId: req.userId }))) {
          return res.status(404).json({ error: 'Linked IOU not found.' })
        }
        const document = {
          ...update,
          ownerId: req.userId,
          createdAt: now,
          ...(groupId ? { groupId, groupTitle } : {}),
          ...(linkedOweId ? { linkedOweId, isSettled: Boolean(req.body.isSettled) } : {}),
        }
        const result = await collection.insertOne(document)
        return res.status(201).json({ ...document, _id: result.insertedId })
      }
      if (!req.query.id) return res.status(400).json({ error: 'Transaction id is required' })
      let id
      try {
        if (!ObjectId.isValid(req.query.id)) return res.status(400).json({ error: 'Invalid transaction id' })
        id = new ObjectId(req.query.id)
      } catch { return res.status(400).json({ error: 'Invalid transaction id' }) }
      const result = await collection.findOneAndUpdate({ _id: id, ownerId: req.userId }, { $set: update }, { returnDocument: 'after' })
      if (!result) return res.status(404).json({ error: 'Transaction not found' })
      if (result.linkedOweId && ObjectId.isValid(result.linkedOweId)) {
        await db.collection('owes').updateOne({ _id: new ObjectId(result.linkedOweId), ownerId: req.userId }, { $set: { amountPaise, note: update.description, date: update.transactionDate.toISOString().slice(0, 10), updatedAt: now } })
      }
      return res.status(200).json(result)
    }

    if (req.method === 'DELETE') {
      if (!req.query.id) return res.status(400).json({ error: 'Transaction id is required' })
      let id
      try {
        if (!ObjectId.isValid(req.query.id)) return res.status(400).json({ error: 'Invalid transaction id' })
        id = new ObjectId(req.query.id)
      } catch { return res.status(400).json({ error: 'Invalid transaction id' }) }
      const existing = await collection.findOne({ _id: id, ownerId: req.userId }, { projection: { linkedOweId: 1, groupId: 1 } })
      const result = await collection.deleteOne({ _id: id, ownerId: req.userId })
      if (!result.deletedCount) return res.status(404).json({ error: 'Transaction not found' })
      const linkedOweId = existing?.linkedOweId
      if (linkedOweId && ObjectId.isValid(linkedOweId)) await db.collection('owes').deleteOne({ _id: new ObjectId(linkedOweId), ownerId: req.userId })
      if (existing?.groupId) {
        const remaining = await collection.find({ ownerId: req.userId, groupId: existing.groupId }, { projection: { _id: 1 } }).toArray()
        if (remaining.length === 1) {
          await collection.updateOne({ _id: remaining[0]._id, ownerId: req.userId }, { $unset: { groupId: '', groupTitle: '' }, $set: { updatedAt: new Date() } })
        }
      }
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
