import analytics from '../server/routes/analytics.js'
import auth from '../server/routes/auth.js'
import dashboard from '../server/routes/dashboard.js'
import exportData from '../server/routes/export.js'
import extractOwes from '../server/routes/extract-owes.js'
import extract from '../server/routes/extract.js'
import logout from '../server/routes/logout.js'
import owes from '../server/routes/owes.js'
import people from '../server/routes/people.js'
import profile from '../server/routes/profile.js'
import scanScreenshot from '../server/routes/scan-screenshot.js'
import transactions from '../server/routes/transactions.js'
import transcribe from '../server/routes/transcribe.js'

const handlers = {
  analytics,
  auth,
  dashboard,
  export: exportData,
  'extract-owes': extractOwes,
  extract,
  logout,
  owes,
  people,
  profile,
  'scan-screenshot': scanScreenshot,
  transactions,
  transcribe,
}

export default async function handler(req, res) {
  const route = String(req.query?.route || '')
  const routeHandler = handlers[route]
  if (!routeHandler) return res.status(404).json({ error: 'Not found' })
  return routeHandler(req, res)
}
