import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'
import { indiaNowParts, indiaStartUtc } from './_lib/date.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > 64 * 1024) return res.status(413).json({ error: 'Request is too large' })
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const collection = (await getDb()).collection('transactions')
    const now = new Date()
    const india = indiaNowParts(now)
    let periodYear = india.year
    let periodMonth = india.month - 5
    if (periodMonth < 1) {
      periodYear -= 1
      periodMonth += 12
    }
    const period = req.query.period === 'all'
      ? new Date('2000-01-01T00:00:00.000Z')
      : indiaStartUtc(periodYear, periodMonth)
    const rows = await collection.find({ transactionDate: { $gte: period } }).sort({ transactionDate: 1 }).toArray()
    const byDay = {}
    const byMonth = {}
    const byCategory = {}
    for (const row of rows) {
      const date = new Date(row.transactionDate)
      const indiaDate = indiaNowParts(date)
      const day = `${indiaDate.year}-${String(indiaDate.month).padStart(2, '0')}-${String(indiaDate.day).padStart(2, '0')}`
      const month = `${indiaDate.year}-${String(indiaDate.month).padStart(2, '0')}`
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
