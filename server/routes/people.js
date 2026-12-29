import { ObjectId } from 'mongodb'
import { getDb } from '../lib/mongo.js'
import { requireAuth, setCors } from '../lib/auth.js'
import { formatPersonDisplayName, normalizePersonName } from '../lib/owes.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return

  try {
    const db = await getDb()
    const peopleCol = db.collection('people')
    const owesCol = db.collection('owes')
    const ownerId = req.userId

    if (req.method === 'GET') {
      const people = await peopleCol.find({ ownerId }).sort({ name: 1 }).toArray()
      return res.status(200).json({ people })
    }

    if (req.method === 'POST') {
      const name = formatPersonDisplayName(req.body?.name)
      if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a valid name (1–80 characters).' })
      const normalizedName = normalizePersonName(name)
      const existing = await peopleCol.findOne({ normalizedName, ownerId })
      if (existing) return res.status(200).json({ person: existing, reused: true })
      const doc = { name, normalizedName, ownerId, createdAt: new Date() }
      const result = await peopleCol.insertOne(doc)
      return res.status(201).json({ person: { ...doc, _id: result.insertedId }, reused: false })
    }

    if (req.method === 'PUT') {
      if (req.body?.action === 'merge') {
        const { sourceId, targetId } = req.body
        if (!ObjectId.isValid(sourceId) || !ObjectId.isValid(targetId) || sourceId === targetId) {
          return res.status(400).json({ error: 'Choose two different people to merge.' })
        }
        const sourceObjId = new ObjectId(sourceId)
        const targetObjId = new ObjectId(targetId)
        const [source, target] = await Promise.all([
          peopleCol.findOne({ _id: sourceObjId, ownerId }),
          peopleCol.findOne({ _id: targetObjId, ownerId }),
        ])
        if (!source || !target) return res.status(404).json({ error: 'Person not found.' })
        const sourceEntries = await owesCol.find({ personId: sourceId, ownerId }, { projection: { _id: 1, direction: 1 } }).toArray()
        await owesCol.updateMany(
          { personId: sourceId, ownerId },
          { $set: { personId: targetId, updatedAt: new Date() } },
        )
        const lentOweIds = sourceEntries.filter((entry) => entry.direction === 'they_owe').map((entry) => String(entry._id))
        if (lentOweIds.length) {
          await db.collection('transactions').updateMany(
            { ownerId, linkedOweId: { $in: lentOweIds } },
            { $set: { title: `Lent to ${target.name}`, updatedAt: new Date() } },
          )
        }
        await peopleCol.deleteOne({ _id: sourceObjId, ownerId })
        return res.status(200).json({ mergedInto: target })
      }

      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid person id.' })
      const name = formatPersonDisplayName(req.body?.name)
      if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a valid name (1–80 characters).' })
      const normalizedName = normalizePersonName(name)
      const conflict = await peopleCol.findOne({ normalizedName, ownerId, _id: { $ne: new ObjectId(id) } })
      if (conflict) {
        return res.status(409).json({ error: `"${conflict.name}" already exists. Use Merge instead.` })
      }
      const updated = await peopleCol.findOneAndUpdate(
        { _id: new ObjectId(id), ownerId },
        { $set: { name, normalizedName } },
        { returnDocument: 'after' },
      )
      if (!updated) return res.status(404).json({ error: 'Person not found.' })
      const linkedOwes = await owesCol.find({ personId: id, ownerId, direction: 'they_owe' }, { projection: { _id: 1 } }).toArray()
      const linkedOweIds = linkedOwes.map((entry) => String(entry._id))
      if (linkedOweIds.length) {
        await db.collection('transactions').updateMany(
          { ownerId, linkedOweId: { $in: linkedOweIds } },
          { $set: { title: `Lent to ${name}`, updatedAt: new Date() } },
        )
      }
      return res.status(200).json({ person: updated })
    }

    if (req.method === 'DELETE') {
      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid person id.' })
      const personOwes = await owesCol.find({ personId: id, ownerId }, { projection: { _id: 1 } }).toArray()
      const oweIds = personOwes.map((entry) => String(entry._id))
      if (oweIds.length) await db.collection('transactions').deleteMany({ ownerId, linkedOweId: { $in: oweIds } })
      await owesCol.deleteMany({ personId: id, ownerId })
      const result = await peopleCol.deleteOne({ _id: new ObjectId(id), ownerId })
      if (!result.deletedCount) return res.status(404).json({ error: 'Person not found.' })
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error('[people]', error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
