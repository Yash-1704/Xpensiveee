import { ObjectId } from 'mongodb'
import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'
import { indiaNowParts } from './_lib/date.js'
import {
  computeOwesSummary,
  formatPersonDisplayName,
  normalizePersonName,
  validateOwePayload,
} from './_lib/owes.js'

function todayIndiaIso() {
  const { year, month, day } = indiaNowParts(new Date())
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

async function resolvePersonId(peopleCol, personId, personName, ownerId) {
  if (personId && ObjectId.isValid(personId)) {
    const found = await peopleCol.findOne({ _id: new ObjectId(personId), ownerId })
    if (found) return String(found._id)
  }
  const cleanName = formatPersonDisplayName(personName)
  if (!cleanName) return null
  const normalizedName = normalizePersonName(cleanName)
  const existing = await peopleCol.findOne({ normalizedName, ownerId })
  if (existing) return String(existing._id)
  const result = await peopleCol.insertOne({
    name: cleanName,
    normalizedName,
    ownerId,
    createdAt: new Date(),
  })
  return String(result.insertedId)
}

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return

  try {
    const db = await getDb()
    const peopleCol = db.collection('people')
    const owesCol = db.collection('owes')
    const ownerId = req.userId

    if (req.method === 'GET') {
      const [people, owes] = await Promise.all([
        peopleCol.find({ ownerId }).sort({ name: 1 }).toArray(),
        owesCol.find({ ownerId }).sort({ date: -1, createdAt: -1 }).toArray(),
      ])
      const summary = computeOwesSummary(people, owes)
      return res.status(200).json({
        people: people.map((p) => ({ ...p, _id: String(p._id) })),
        owes: owes.map((o) => ({ ...o, _id: String(o._id) })),
        summary,
      })
    }

    if (req.method === 'POST') {
      const error = validateOwePayload(req.body)
      if (error) return res.status(400).json({ error })
      const resolvedPersonId = await resolvePersonId(peopleCol, req.body.personId, req.body.personName, ownerId)
      if (!resolvedPersonId) return res.status(400).json({ error: 'Choose or add a person.' })
      const amountPaise = req.body.amountPaise != null
        ? Number(req.body.amountPaise)
        : Math.round(Number(req.body.amount) * 100)
      const now = new Date()
      const doc = {
        ownerId,
        personId: resolvedPersonId,
        direction: req.body.direction,
        amountPaise,
        note: String(req.body.note || '').trim(),
        date: req.body.date || todayIndiaIso(),
        settled: false,
        settledAt: null,
        createdAt: now,
        updatedAt: now,
      }
      const result = await owesCol.insertOne(doc)
      return res.status(201).json({ ...doc, _id: String(result.insertedId) })
    }

    if (req.method === 'PUT') {
      if (req.body?.action === 'settle_person') {
        const personId = String(req.body.personId || '')
        if (!personId || !ObjectId.isValid(personId)) return res.status(400).json({ error: 'Invalid person id.' })
        const now = new Date()
        const result = await owesCol.updateMany(
          { ownerId, personId, settled: false },
          { $set: { settled: true, settledAt: now.toISOString(), updatedAt: now } },
        )
        return res.status(200).json({ settledCount: result.modifiedCount })
      }

      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid owe id.' })
      const existing = await owesCol.findOne({ _id: new ObjectId(id), ownerId })
      if (!existing) return res.status(404).json({ error: 'Entry not found.' })

      const now = new Date()
      const update = { updatedAt: now }

      if (typeof req.body?.settled === 'boolean') {
        update.settled = req.body.settled
        update.settledAt = req.body.settled ? now.toISOString() : null
      }
      if (req.body?.direction || req.body?.amount != null || req.body?.amountPaise != null || req.body?.personId || req.body?.personName) {
        const candidate = {
          direction: req.body.direction ?? existing.direction,
          amountPaise: req.body.amountPaise != null
            ? Number(req.body.amountPaise)
            : req.body.amount != null
              ? Math.round(Number(req.body.amount) * 100)
              : existing.amountPaise,
          personId: req.body.personId ?? existing.personId,
          personName: req.body.personName,
          note: req.body.note ?? existing.note,
          date: req.body.date ?? existing.date,
        }
        const validationError = validateOwePayload(candidate)
        if (validationError) return res.status(400).json({ error: validationError })
        const resolvedPersonId = await resolvePersonId(peopleCol, candidate.personId, candidate.personName, ownerId)
        if (!resolvedPersonId) return res.status(400).json({ error: 'Choose or add a person.' })
        update.personId = resolvedPersonId
        update.direction = candidate.direction
        update.amountPaise = candidate.amountPaise
        update.note = String(candidate.note || '').trim()
        update.date = candidate.date
      }

      const updated = await owesCol.findOneAndUpdate(
        { _id: new ObjectId(id), ownerId },
        { $set: update },
        { returnDocument: 'after' },
      )
      return res.status(200).json({ ...updated, _id: String(updated._id) })
    }

    if (req.method === 'DELETE') {
      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid owe id.' })
      const result = await owesCol.deleteOne({ _id: new ObjectId(id), ownerId })
      if (!result.deletedCount) return res.status(404).json({ error: 'Entry not found.' })
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error('[owes]', error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
