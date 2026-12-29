import { getDb } from './_lib/mongo.js'
import { requireAuth, setCors } from './_lib/auth.js'

export default async function handler(req, res) {
  if (setCors(req, res)) return
  if (!requireAuth(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const rows = await (await getDb()).collection('transactions').find({ ownerId: req.userId }).sort({ transactionDate: -1 }).toArray()
    const escape = (value) => {
      let text = String(value ?? '')
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
      return `"${text.replaceAll('"', '""')}"`
    }
    const lines = [
      'Amount (Paise),Amount (INR),Type,Title,Category,Description,Transaction Date',
      ...rows.map((row) => [
        row.amountPaise,
        (row.amountPaise / 100).toFixed(2),
        row.type,
        row.title,
        row.category,
        row.description,
        new Date(row.transactionDate).toISOString().slice(0, 10),
      ].map(escape).join(',')),
    ]
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="xpensivee-transactions.csv"')
    return res.status(200).send(lines.join('\n'))
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Failed to export transactions' })
  }
}
