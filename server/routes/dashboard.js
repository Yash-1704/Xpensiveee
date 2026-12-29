import { getDb } from '../lib/mongo.js'
import { requireAuth, setCors } from '../lib/auth.js'
import { indiaNowParts, indiaStartUtc, nextMonthUtc, previousMonthParts } from '../lib/date.js'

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
    const monthStart = indiaStartUtc(india.year, india.month)
    const nextMonth = nextMonthUtc(india.year, india.month)
    const previous = previousMonthParts(india.year, india.month)
    const previousMonth = indiaStartUtc(previous.year, previous.month)
    const todayStart = indiaStartUtc(india.year, india.month, india.day)
    const todayEnd = indiaStartUtc(india.year, india.month, india.day + 1)
    let monthlyYear = india.year
    let monthlyMonth = india.month - 5
    if (monthlyMonth < 1) {
      monthlyYear -= 1
      monthlyMonth += 12
    }
    const monthlyStart = indiaStartUtc(monthlyYear, monthlyMonth)

    const categoryMonthParam = String(req.query?.categoryMonth || '').trim()
    let catYear = india.year
    let catMonth = india.month
    if (/^\d{4}-\d{2}$/.test(categoryMonthParam)) {
      const [y, m] = categoryMonthParam.split('-').map(Number)
      if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
        catYear = y
        catMonth = m
      }
    }
    const catMonthStart = indiaStartUtc(catYear, catMonth)
    const catNextMonth = nextMonthUtc(catYear, catMonth)

    const [monthRows, todayRows, previousRows, recent, categoryRows, monthlyRows] = await Promise.all([
      collection.find({ ...owner, transactionDate: { $gte: monthStart, $lt: nextMonth } }).toArray(),
      collection.find({ ...owner, type: 'expense', transactionDate: { $gte: todayStart, $lt: todayEnd } }).toArray(),
      collection.find({ ...owner, transactionDate: { $gte: previousMonth, $lt: monthStart } }).toArray(),
      collection.find(owner).sort({ transactionDate: -1, createdAt: -1 }).limit(6).toArray(),
      collection.aggregate([
        { $match: { ...owner, type: 'expense', transactionDate: { $gte: catMonthStart, $lt: catNextMonth } } },
        { $group: { _id: '$category', amountPaise: { $sum: '$amountPaise' } } },
        { $sort: { amountPaise: -1 } },
      ]).toArray(),
      collection.aggregate([
        { $match: { ...owner, type: 'expense', transactionDate: { $gte: monthlyStart, $lt: nextMonth } } },
        { $group: {
          _id: {
            year: { $year: { date: '$transactionDate', timezone: 'Asia/Kolkata' } },
            month: { $month: { date: '$transactionDate', timezone: 'Asia/Kolkata' } },
          },
          amountPaise: { $sum: '$amountPaise' },
        } },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]).toArray(),
    ])

    const sum = (rows, type) => rows.filter((row) => row.type === type).reduce((total, row) => total + row.amountPaise, 0)
    const previousExpense = sum(previousRows, 'expense')
    return res.status(200).json({
      monthExpense: sum(monthRows, 'expense'),
      monthIncome: sum(monthRows, 'income'),
      balance: sum(monthRows, 'income') - sum(monthRows, 'expense'),
      todayExpense: todayRows.reduce((total, row) => total + row.amountPaise, 0),
      previousExpense,
      recent,
      categoryRows: categoryRows.map((row) => ({ category: row._id, amountPaise: row.amountPaise })),
      monthlyRows: monthlyRows.map((row) => ({ year: row._id.year, month: row._id.month, amountPaise: row.amountPaise })),
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Failed to calculate dashboard' })
  }
}
