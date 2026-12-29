export function indiaNowParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) }
}

export function indiaStartUtc(year, month, day = 1) {
  return new Date(Date.UTC(year, month - 1, day) - 5 * 60 * 60 * 1000 - 30 * 60 * 1000)
}

export function nextMonthUtc(year, month) {
  if (month === 12) return indiaStartUtc(year + 1, 1)
  return indiaStartUtc(year, month + 1)
}

export function previousMonthParts(year, month) {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
}
