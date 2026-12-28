import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const collection = (await getDb()).collection('transactions')
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    const previousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)

    const [monthRows, todayRows, previousRows, recent, categoryRows, monthlyRows] = await Promise.all([
      collection.find({ transactionDate: { $gte: monthStart, $lt: nextMonth } }).toArray(),
      collection.find({ type: 'expense', transactionDate: { $gte: todayStart, $lt: todayEnd } }).toArray(),
      collection.find({ transactionDate: { $gte: previousMonth, $lt: monthStart } }).toArray(),
      collection.find().sort({ transactionDate: -1, createdAt: -1 }).limit(6).toArray(),
      collection.aggregate([
        { $match: { type: 'expense', transactionDate: { $gte: monthStart, $lt: nextMonth } } },
        { $group: { _id: '$category', amountPaise: { $sum: '$amountPaise' } } },
        { $sort: { amountPaise: -1 } },
      ]).toArray(),
      collection.aggregate([
        { $match: { type: 'expense', transactionDate: { $gte: new Date(now.getFullYear(), now.getMonth() - 5, 1), $lt: nextMonth } } },
        { $group: {
          _id: { year: { $year: '$transactionDate' }, month: { $month: '$transactionDate' } },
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
