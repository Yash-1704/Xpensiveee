const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function extractionRequest(text) {
  const description = String(text || '').trim()
  if (!description) throw new Error('Describe the transaction first')
  return {
    path: '/api/extract',
    options: { method: 'POST', body: JSON.stringify({ text: description }) },
  }
}

export async function requestExtraction(text, request) {
  const { path, options } = extractionRequest(text)
  const response = await request(path, options)
  let extracted
  try { extracted = await response.json() } catch {
    throw new Error('The extraction service returned an unreadable response. Try again.')
  }
  if (!extracted || typeof extracted !== 'object' || Array.isArray(extracted)) {
    throw new Error('The extraction service returned an invalid response. Try again.')
  }
  return extracted
}

export function createExtractionGate() {
  let inFlight = false
  return {
    begin() {
      if (inFlight) return false
      inFlight = true
      return true
    },
    finish() { inFlight = false },
  }
}

export function applyExtraction(current, extracted) {
  const amount = Number(extracted.amount)
  const hasAmount = Number.isFinite(amount) && amount > 0
  const hasTitle = typeof extracted.title === 'string' && Boolean(extracted.title.trim())
  const hasType = extracted.type === 'expense' || extracted.type === 'income'
  const preview = {
    ...current,
    amount: hasAmount ? String(extracted.amount) : current.amount,
    type: hasType ? extracted.type : current.type,
    title: hasTitle ? extracted.title.trim() : current.title,
    category: categories.includes(extracted.category) ? extracted.category : current.category,
    description: typeof extracted.description === 'string' ? extracted.description.trim() : current.description,
    transactionDate: isDate(extracted.transactionDate) ? extracted.transactionDate : current.transactionDate,
  }
  return { preview, complete: hasAmount && hasType && hasTitle }
}
