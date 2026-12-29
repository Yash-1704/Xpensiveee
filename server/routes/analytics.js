import { getDb } from '../lib/mongo.js'
import { requireAuth, setCors } from '../lib/auth.js'
import { indiaNowParts, indiaStartUtc, nextMonthUtc } from '../lib/date.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  const contentLength = Number(req.headers['content-length'] || 0)
  if (contentLength > 64 * 1024) return res.status(413).json({ error: 'Request is too large' })
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const collection = (await getDb()).collection('transactions')
    const owner = { ownerId: req.userId, isSettled: { $ne: true } }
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
    const rows = await collection.find({ ...owner, transactionDate: { $gte: period } }).sort({ transactionDate: 1 }).toArray()
    const largestExpense = await collection.findOne({ ...owner, type: 'expense' }, { sort: { amountPaise: -1, transactionDate: -1 }, projection: { title: 1, description: 1, amountPaise: 1, transactionDate: 1 } })
    const categoryRowsSource = req.query.categoryPeriod === 'all'
      ? await collection.find({ ...owner, type: 'expense', transactionDate: { $gte: new Date('2000-01-01T00:00:00.000Z') } }).sort({ transactionDate: 1 }).toArray()
      : rows.filter((row) => row.type === 'expense')
    const yearStart = indiaStartUtc(india.year, 1)
    const yearEnd = nextMonthUtc(india.year, india.month)
    const yearExpense = await collection.aggregate([
      { $match: { ...owner, type: 'expense', transactionDate: { $gte: yearStart, $lt: yearEnd } } },
      { $group: { _id: null, amountPaise: { $sum: '$amountPaise' } } },
    ]).toArray()
    const byDay = {}
    const byMonth = {}
    const byCategory = {}
    const categoryByMonth = {}
    const byNecessity = { essential: 0, useful: 0, avoidable: 0 }
    const byNecessityAll = { essential: 0, useful: 0, avoidable: 0 }
    for (const row of rows) {
      const date = new Date(row.transactionDate)
      const indiaDate = indiaNowParts(date)
      const day = `${indiaDate.year}-${String(indiaDate.month).padStart(2, '0')}-${String(indiaDate.day).padStart(2, '0')}`
      const month = `${indiaDate.year}-${String(indiaDate.month).padStart(2, '0')}`
      byDay[day] ||= { date: day, expense: 0, income: 0 }
      byMonth[month] ||= { month, expense: 0, income: 0 }
      byDay[day][row.type] += row.amountPaise
      byMonth[month][row.type] += row.amountPaise
      if (row.type === 'expense' && month === `${india.year}-${String(india.month).padStart(2, '0')}`) {
        const necessity = ['essential', 'useful', 'avoidable'].includes(row.necessity) ? row.necessity : 'useful'
        byNecessity[necessity] += row.amountPaise
      }
    }
    for (const row of categoryRowsSource) {
      const necessity = ['essential', 'useful', 'avoidable'].includes(row.necessity) ? row.necessity : 'useful'
      byNecessityAll[necessity] += row.amountPaise
      const date = indiaNowParts(new Date(row.transactionDate))
      const month = `${date.year}-${String(date.month).padStart(2, '0')}`
      byCategory[row.category] = (byCategory[row.category] || 0) + row.amountPaise
      categoryByMonth[month] ||= {}
      categoryByMonth[month][row.category] = (categoryByMonth[month][row.category] || 0) + row.amountPaise
    }
    const dailyRows = Object.values(byDay)
    if (dailyRows.length > 1) {
      const start = new Date(`${dailyRows[0].date}T00:00:00.000Z`)
      const end = new Date(`${dailyRows[dailyRows.length - 1].date}T00:00:00.000Z`)
      const filledDays = []
      for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
        const date = cursor.toISOString().slice(0, 10)
        filledDays.push(byDay[date] || { date, expense: 0, income: 0 })
      }
      dailyRows.splice(0, dailyRows.length, ...filledDays)
    }
    return res.status(200).json({
      daily: dailyRows,
      monthly: Object.values(byMonth),
      category: Object.entries(byCategory).map(([category, amountPaise]) => ({ category, amountPaise })).sort((a, b) => b.amountPaise - a.amountPaise),
      categoryByMonth,
      availableMonths: Object.keys(categoryByMonth).sort().reverse(),
      largestExpense,
      necessity: Object.entries(byNecessity).map(([necessity, amountPaise]) => ({ necessity, amountPaise })),
      necessityAll: Object.entries(byNecessityAll).map(([necessity, amountPaise]) => ({ necessity, amountPaise })),
      yearTotalPaise: Number.isFinite(Number(yearExpense[0]?.amountPaise)) ? Number(yearExpense[0].amountPaise) : 0,
      yearElapsedDays: Math.max(0, Math.round((indiaStartUtc(india.year, india.month, india.day + 1) - yearStart) / 86_400_000)),
      yearElapsedMonths: Math.max(0, Number(india.month) || 0),
    })
  } catch (error) {
    console.error('[analytics]', error)
    return res.status(500).json({ error: 'Failed to calculate analytics' })
  }
}
