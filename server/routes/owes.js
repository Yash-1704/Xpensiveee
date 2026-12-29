import { ObjectId } from 'mongodb'
import { getDb } from '../lib/mongo.js'
import { requireAuth, setCors } from '../lib/auth.js'
import { indiaNowParts } from '../lib/date.js'
import {
  computeOwesSummary,
  formatPersonDisplayName,
  normalizePersonName,
  validateOwePayload,
} from '../lib/owes.js'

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
      const oweId = String(result.insertedId)
      let linkedTransactionId = null
      if (doc.direction === 'they_owe') {
        const txResult = await db.collection('transactions').insertOne({
          ownerId,
          amountPaise,
          type: 'expense',
          title: `Lent to ${(await peopleCol.findOne({ _id: new ObjectId(resolvedPersonId), ownerId }))?.name || 'person'}`,
          category: 'Other',
          necessity: 'useful',
          description: doc.note || '',
          transactionDate: new Date(`${doc.date}T00:00:00.000Z`),
          linkedOweId: oweId,
          isSettled: false,
          createdAt: now,
          updatedAt: now,
        })
        linkedTransactionId = String(txResult.insertedId)
      }
      return res.status(201).json({ ...doc, _id: oweId, linkedTransactionId })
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
        const settledOwes = await owesCol.find({ ownerId, personId, settled: true }, { projection: { _id: 1 } }).toArray()
        const oweIds = settledOwes.map((entry) => String(entry._id))
        if (oweIds.length) await db.collection('transactions').updateMany({ ownerId, linkedOweId: { $in: oweIds } }, { $set: { isSettled: true, updatedAt: now } })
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
        await db.collection('transactions').updateMany({ linkedOweId: id, ownerId }, { $set: { isSettled: req.body.settled, updatedAt: now } })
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
      if (existing.direction === 'they_owe' && update.direction === 'i_owe') {
        await db.collection('transactions').deleteMany({ linkedOweId: id, ownerId })
      }
      if (existing.direction === 'they_owe' && update.amountPaise) {
        await db.collection('transactions').updateMany({ linkedOweId: id, ownerId }, { $set: { amountPaise: update.amountPaise, updatedAt: now } })
      }
      if (updated.direction === 'they_owe') {
        const person = await peopleCol.findOne({ _id: new ObjectId(updated.personId), ownerId })
        const linked = await db.collection('transactions').findOne({ linkedOweId: id, ownerId })
        if (!linked) {
          await db.collection('transactions').insertOne({ ownerId, amountPaise: updated.amountPaise, type: 'expense', title: `Lent to ${person?.name || 'person'}`, category: 'Other', necessity: 'useful', description: updated.note || '', transactionDate: new Date(`${updated.date}T00:00:00.000Z`), linkedOweId: id, isSettled: Boolean(updated.settled), createdAt: now, updatedAt: now })
        } else if (update.personId || update.note != null || update.date) {
          await db.collection('transactions').updateOne({ _id: linked._id, ownerId }, { $set: { title: `Lent to ${person?.name || 'person'}`, description: updated.note || '', transactionDate: new Date(`${updated.date}T00:00:00.000Z`), updatedAt: now } })
        }
      }
      return res.status(200).json({ ...updated, _id: String(updated._id) })
    }

    if (req.method === 'DELETE') {
      const id = req.query.id
      if (!id || !ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid owe id.' })
      const result = await owesCol.deleteOne({ _id: new ObjectId(id), ownerId })
      if (!result.deletedCount) return res.status(404).json({ error: 'Entry not found.' })
      await db.collection('transactions').deleteMany({ linkedOweId: id, ownerId })
      return res.status(200).json({ deleted: true })
    }

    return res.status(405).json({ error: 'Method not allowed' })
  } catch (error) {
    console.error('[owes]', error)
    return res.status(500).json({ error: 'Database operation failed' })
  }
}
