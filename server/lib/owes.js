export const OWE_DIRECTIONS = ['i_owe', 'they_owe']

export function formatPersonDisplayName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ')
}

export function normalizePersonName(name) {
  return formatPersonDisplayName(name).toLocaleLowerCase()
}

export function findMatchingPerson(name, people = []) {
  const normalized = normalizePersonName(name)
  if (!normalized) return null
  return people.find((person) => normalizePersonName(person.normalizedName || person.name) === normalized) || null
}

export function computePersonBalance(entries = []) {
  let theyOwePaise = 0
  let iOwePaise = 0
  let openCount = 0
  for (const entry of entries) {
    if (entry.settled) continue
    openCount += 1
    const amount = Math.round(Number(entry.amountPaise) || 0)
    if (entry.direction === 'they_owe') theyOwePaise += amount
    else if (entry.direction === 'i_owe') iOwePaise += amount
  }
  const netPaise = theyOwePaise - iOwePaise
  const status = netPaise > 0 ? 'owed_to_you' : netPaise < 0 ? 'you_owe' : 'settled'
  return {
    theyOwePaise,
    iOwePaise,
    netPaise,
    openCount,
    totalCount: entries.length,
    status,
  }
}

export function computeOwesSummary(people = [], owes = []) {
  const byPerson = new Map()
  for (const entry of owes) {
    const key = String(entry.personId)
    if (!byPerson.has(key)) byPerson.set(key, [])
    byPerson.get(key).push(entry)
  }

  let totalOwedToYouPaise = 0
  let totalYouOwePaise = 0

  const peopleSummaries = people.map((person) => {
    const id = String(person._id || person.id)
    const entries = byPerson.get(id) || []
    const balance = computePersonBalance(entries)
    if (balance.netPaise > 0) totalOwedToYouPaise += balance.netPaise
    else if (balance.netPaise < 0) totalYouOwePaise += Math.abs(balance.netPaise)
    return {
      ...person,
      _id: id,
      ...balance,
    }
  }).sort((a, b) => {
    const diff = Math.abs(b.netPaise) - Math.abs(a.netPaise)
    if (diff !== 0) return diff
    return String(a.name).localeCompare(String(b.name))
  })

  return {
    totalOwedToYouPaise,
    totalYouOwePaise,
    netPaise: totalOwedToYouPaise - totalYouOwePaise,
    people: peopleSummaries,
  }
}

export function validateOwePayload(body = {}) {
  if (!OWE_DIRECTIONS.includes(body.direction)) return 'Choose whether you owe or they owe you.'
  const amountPaise = body.amountPaise != null
    ? Number(body.amountPaise)
    : Math.round(Number(body.amount) * 100)
  if (!Number.isInteger(amountPaise) || amountPaise <= 0 || amountPaise > 100_000_000_000) {
    return 'Enter a valid positive amount.'
  }
  const hasPerson = Boolean(String(body.personId || '').trim() || formatPersonDisplayName(body.personName))
  if (!hasPerson) return 'Choose or add a person.'
  const note = String(body.note || '')
  if (note.length > 300) return 'Keep the note under 300 characters.'
  if (body.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) {
    return 'Choose a valid date.'
  }
  return ''
}

export function validateExtractedOwes(value, existingPeople = []) {
  const rawItems = Array.isArray(value?.owes)
    ? value.owes
    : Array.isArray(value) ? value : [value]
  if (!rawItems.length || rawItems.length > 20) {
    throw new Error('Extraction must contain between one and twenty IOUs')
  }
  return rawItems.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Invalid IOU item')
    }
    const direction = OWE_DIRECTIONS.includes(item.direction) ? item.direction : null
    const numAmount = Number(item.amount)
    const amount = Number.isFinite(numAmount) && numAmount > 0 && numAmount <= 1_000_000_000
      ? numAmount
      : null
    const rawName = formatPersonDisplayName(item.personName || item.person || '')
    const matched = rawName ? findMatchingPerson(rawName, existingPeople) : null
    const note = typeof item.note === 'string' && item.note.length <= 300 ? item.note.trim() : ''
    const date = typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : null
    const reviewReasons = Array.isArray(item.reviewReasons)
      ? item.reviewReasons.filter((r) => typeof r === 'string' && r.length <= 40)
      : []
    if (!direction && !reviewReasons.includes('direction')) reviewReasons.push('direction')
    if (amount == null && !reviewReasons.includes('amount')) reviewReasons.push('amount')
    if (!rawName && !reviewReasons.includes('person')) reviewReasons.push('person')
    if (item.needsReview && !reviewReasons.length) reviewReasons.push('review')

    return {
      direction,
      amount,
      personId: matched ? String(matched._id || matched.id) : null,
      personName: matched ? matched.name : rawName,
      isExistingPerson: Boolean(matched),
      note,
      date,
      needsReview: reviewReasons.length > 0,
      reviewReasons,
    }
  })
}
