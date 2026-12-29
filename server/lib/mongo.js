import { MongoClient } from 'mongodb'

let clientPromise

export async function getDb() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured')
  if (!clientPromise) clientPromise = new MongoClient(process.env.MONGODB_URI).connect()
  const client = await clientPromise
  const db = client.db(process.env.MONGODB_DB_NAME || 'xpensivee')
  await db.collection('transactions').createIndex({ transactionDate: -1 })
  await db.collection('transactions').createIndex({ type: 1, transactionDate: -1 })
  await db.collection('transactions').createIndex({ category: 1 })
  await db.collection('transactions').createIndex({ ownerId: 1, transactionDate: -1 })
  await db.collection('people').createIndex({ ownerId: 1, normalizedName: 1 })
  await db.collection('owes').createIndex({ ownerId: 1, date: -1 })
  return db
}
