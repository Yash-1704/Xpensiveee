export const CATEGORIES = [
  'Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health',
  'Entertainment', 'Education', 'Salary', 'Other',
]
export const NECESSITIES = ['essential', 'useful', 'avoidable']

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function parsePositiveInteger(value, max = 1_000_000_000_00) {
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 && number <= max ? number : null
}

export function rupeesToPaise(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const text = String(value).trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null
  const [rupees, fraction = ''] = text.split('.')
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'))
  return parsePositiveInteger(paise)
}

export function validateTransaction(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'Invalid request body'
  }
  let amountPaise
  if (body.amountPaise != null) {
    amountPaise = parsePositiveInteger(body.amountPaise)
  } else if (body.amount != null) {
    amountPaise = rupeesToPaise(body.amount)
    if (!amountPaise) {
      return 'A valid positive amount is required'
    }
  }
  if (!amountPaise || !Number.isSafeInteger(amountPaise)) {
    return 'A valid positive amount is required'
  }
  if (!['expense', 'income'].includes(body.type)) return 'Type must be expense or income'
  if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 120) {
    return 'Title is required and must be 120 characters or fewer'
  }
  if (!CATEGORIES.includes(body.category)) return 'Category is invalid'
  if (body.necessity != null && !NECESSITIES.includes(body.necessity)) return 'Necessity is invalid'
  if (typeof body.description !== 'undefined' && typeof body.description !== 'string') {
    return 'Description must be text'
  }
  if (typeof body.description === 'string' && body.description.length > 500) {
    return 'Description must be 500 characters or fewer'
  }
  if (typeof body.transactionDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.transactionDate)) {
    return 'Transaction date must use YYYY-MM-DD'
  }
  const [year, month, day] = body.transactionDate.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return 'Transaction date is invalid'
  return null
}

export function transactionDateToUtc(dateText) {
  return new Date(`${dateText}T00:00:00.000Z`)
}
