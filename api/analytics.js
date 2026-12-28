import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const collection = (await getDb()).collection('transactions')
    const now = new Date()
    const period = req.query.period === 'all' ? new Date(2000, 0, 1) : new Date(now.getFullYear(), now.getMonth() - 5, 1)
    const rows = await collection.find({ transactionDate: { $gte: period } }).sort({ transactionDate: 1 }).toArray()
    const byDay = {}
    const byMonth = {}
    const byCategory = {}
    for (const row of rows) {
      const date = new Date(row.transactionDate)
      const day = date.toISOString().slice(0, 10)
      const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      byDay[day] ||= { date: day, expense: 0, income: 0 }
      byMonth[month] ||= { month, expense: 0, income: 0 }
      byDay[day][row.type] += row.amountPaise
      byMonth[month][row.type] += row.amountPaise
      if (row.type === 'expense') byCategory[row.category] = (byCategory[row.category] || 0) + row.amountPaise
    }
    return res.status(200).json({
      daily: Object.values(byDay),
      monthly: Object.values(byMonth),
      category: Object.entries(byCategory).map(([category, amountPaise]) => ({ category, amountPaise })).sort((a, b) => b.amountPaise - a.amountPaise),
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Failed to calculate analytics' })
  }
}
