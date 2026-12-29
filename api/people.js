import { ObjectId } from 'mongodb'
import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'
import { formatPersonDisplayName, normalizePersonName } from './_lib/owes.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return

  try {
    const db = await getDb()
    const peopleCol = db.collection('people')
    const owesCol = db.collection('owes')

    if (req.method === 'GET') {
      const people = await peopleCol.find().sort({ name: 1 }).toArray()
      return res.status(200).json({ people })
    }

    if (req.method === 'POST') {
      const name = formatPersonDisplayName(req.body?.name)
      if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a valid name (1–80 characters).' })
      const normalizedName = normalizePersonName(name)
      const existing = await peopleCol.findOne({ normalizedName })
      if (existing) return res.status(200).json({ person: existing, reused: true })
      const doc = { name, normalizedName, createdAt: new Date() }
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
          peopleCol.findOne({ _id: sourceObjId }),
          peopleCol.findOne({ _id: targetObjId }),
        ])
        if (!source || !target) return res.status(404).json({ error: 'Person not found.' })
        await owesCol.updateMany(
          { personId: sourceId },
          { $set: { personId: targetId, updatedAt: new Date() } },
        )
        await peopleCol.deleteOne({ _id: sourceObjId })
        return res.status(200).json({ mergedInto: target })
      }

      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid person id.' })
      const name = formatPersonDisplayName(req.body?.name)
      if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a valid name (1–80 characters).' })
      const normalizedName = normalizePersonName(name)
      const conflict = await peopleCol.findOne({ normalizedName, _id: { $ne: new ObjectId(id) } })
      if (conflict) {
        return res.status(409).json({ error: `"${conflict.name}" already exists. Use Merge instead.` })
      }
      const updated = await peopleCol.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { name, normalizedName } },
        { returnDocument: 'after' },
      )
      if (!updated) return res.status(404).json({ error: 'Person not found.' })
      return res.status(200).json({ person: updated })
    }

    if (req.method === 'DELETE') {
      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid person id.' })
      await owesCol.deleteMany({ personId: id })
      const result = await peopleCol.deleteOne({ _id: new ObjectId(id) })
      if (!result.deletedCount) return res.status(404).json({ error: 'Person not found.' })
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error('[people]', error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
