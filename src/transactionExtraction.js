const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']
let draftSequence = 0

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
  const transactions = Array.isArray(extracted.transactions) ? extracted.transactions : [extracted]
  if (!transactions.length || transactions.length > 20 || transactions.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new Error('The extraction service returned an invalid transaction list. Try again.')
  }
  return transactions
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

export function createReviewDraft(extracted = {}) {
  return {
    id: `extracted-${Date.now()}-${draftSequence++}`,
    amount: extracted.amount == null ? '' : String(extracted.amount),
    type: ['expense', 'income'].includes(extracted.type) ? extracted.type : '',
    title: typeof extracted.title === 'string' ? extracted.title : '',
    category: categories.includes(extracted.category) ? extracted.category : 'Other',
    description: typeof extracted.description === 'string' ? extracted.description : '',
    transactionDate: isDate(extracted.transactionDate) ? extracted.transactionDate : '',
    needsReview: Boolean(extracted.needsReview),
    reviewReasons: Array.isArray(extracted.reviewReasons) ? extracted.reviewReasons : [],
    saved: false,
    saveError: '',
  }
}

export function validateReviewDraft(draft) {
  const amount = Number(draft.amount)
  if (!draft.amount || !Number.isFinite(amount) || amount <= 0) return 'Enter a valid positive amount.'
  if (!['expense', 'income'].includes(draft.type)) return 'Choose income or expense.'
  if (!draft.title.trim() || draft.title.trim().length > 120) return 'Enter a title of 120 characters or fewer.'
  if (!categories.includes(draft.category)) return 'Choose a valid category.'
  if (!isDate(draft.transactionDate)) return 'Choose a valid transaction date.'
  if (draft.description.length > 500) return 'Keep the description under 500 characters.'
  return ''
}

export async function saveReviewBatch(drafts, saveOne, onProgress = () => {}) {
  const next = [...drafts]
  let savedThisAttempt = 0
  for (let index = 0; index < next.length; index += 1) {
    const draft = next[index]
    if (draft.saved) continue
    const validationError = validateReviewDraft(draft)
    if (validationError) {
      next[index] = { ...draft, saveError: validationError }
      onProgress([...next])
      continue
    }
    try {
      await saveOne({
        amountPaise: Math.round(Number(draft.amount) * 100),
        type: draft.type,
        title: draft.title.trim(),
        category: draft.category,
        description: draft.description.trim(),
        transactionDate: draft.transactionDate,
      })
      next[index] = { ...draft, saved: true, saveError: '' }
      savedThisAttempt += 1
    } catch (error) {
      const message = error.message === 'AUTH_REQUIRED' ? 'Please sign in again.' : error.message
      next[index] = { ...draft, saveError: message || 'Could not save this transaction.' }
    }
    onProgress([...next])
  }
  return {
    drafts: next,
    savedThisAttempt,
    remaining: next.filter((draft) => !draft.saved).length,
  }
}
