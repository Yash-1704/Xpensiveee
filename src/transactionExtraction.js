const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']
let draftSequence = 0

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function localTodayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function extractionRequest(text) {
  const description = String(text || '').trim()
  if (!description) throw new Error('Describe the transaction first')
  return {
    path: '/api/extract',
    options: { method: 'POST', body: JSON.stringify({ text: description }) },
  }
}

export function transcriptionRequest(audioBase64, mimeType = 'audio/webm') {
  const audio = String(audioBase64 || '').trim()
  if (!audio) throw new Error('No audio was captured')
  return {
    path: '/api/transcribe',
    options: { method: 'POST', body: JSON.stringify({ audio, mimeType }) },
  }
}

export async function requestTranscription(audioBase64, mimeType, request) {
  const { path, options } = transcriptionRequest(audioBase64, mimeType)
  const response = await request(path, options)
  let payload
  try { payload = await response.json() } catch {
    throw new Error('The transcription service returned an unreadable response. Try again.')
  }
  if (!payload || typeof payload !== 'object' || typeof payload.transcript !== 'string' || !payload.transcript.trim()) {
    throw new Error(payload?.error || 'No speech detected in the recording. Hold the mic and try again.')
  }
  return {
    transcript: payload.transcript.trim(),
    lowConfidence: Boolean(payload.lowConfidence),
    confidenceReason: typeof payload.confidenceReason === 'string' ? payload.confidenceReason : '',
    duration: Number.isFinite(Number(payload.duration)) ? Number(payload.duration) : null,
  }
}

export async function requestScreenshotScan(images, request) {
  if (!Array.isArray(images) || !images.length) throw new Error('Upload at least one screenshot.')
  const response = await request('/api/scan-screenshot', {
    method: 'POST',
    body: JSON.stringify({ images }),
  })
  let payload
  try { payload = await response.json() } catch {
    throw new Error('The screenshot scanner returned an unreadable response. Try again.')
  }
  const transactions = Array.isArray(payload?.transactions) ? payload.transactions : []
  if (!transactions.length) {
    throw new Error(payload?.error || 'No transactions were found in the screenshot.')
  }
  return transactions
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
  if (!transactions.length || transactions.length > 100 || transactions.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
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
    necessity: ['essential', 'useful', 'avoidable'].includes(extracted.necessity) ? extracted.necessity : (current.necessity || 'useful'),
    description: typeof extracted.description === 'string' ? extracted.description.trim() : current.description,
    transactionDate: isDate(extracted.transactionDate) ? extracted.transactionDate : current.transactionDate,
  }
  return { preview, complete: hasAmount && hasType && hasTitle }
}

export function createReviewDraft(extracted = {}, options = {}) {
  const baseReasons = Array.isArray(extracted.reviewReasons) ? [...extracted.reviewReasons] : []
  if (options.lowConfidence && !baseReasons.includes('transcript')) baseReasons.push('transcript')
  if (options.lowConfidence && !baseReasons.includes('amount')) baseReasons.push('amount')
  return {
    id: `extracted-${Date.now()}-${draftSequence++}`,
    amount: extracted.amount == null ? '' : String(extracted.amount),
    type: ['expense', 'income'].includes(extracted.type) ? extracted.type : '',
    title: typeof extracted.title === 'string' ? extracted.title : '',
    category: categories.includes(extracted.category) ? extracted.category : 'Other',
    necessity: ['essential', 'useful', 'avoidable'].includes(extracted.necessity) ? extracted.necessity : 'useful',
    description: typeof extracted.description === 'string' ? extracted.description : '',
    transactionDate: isDate(extracted.transactionDate) ? extracted.transactionDate : localTodayIso(),
    needsReview: Boolean(extracted.needsReview) || baseReasons.length > 0,
    reviewReasons: baseReasons,
    selected: options.selected !== false,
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
    let draft = next[index]
    if (draft.saved || draft.selected === false) continue
    if (!isDate(draft.transactionDate)) {
      draft = { ...draft, transactionDate: localTodayIso() }
      next[index] = draft
    }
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
        necessity: draft.necessity || 'useful',
        description: draft.description.trim(),
        transactionDate: draft.transactionDate,
        ...(draft.linkedOweId ? { linkedOweId: draft.linkedOweId } : {}),
        ...(typeof draft.isSettled === 'boolean' ? { isSettled: draft.isSettled } : {}),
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
    remaining: next.filter((draft) => !draft.saved && draft.selected !== false).length,
  }
}
