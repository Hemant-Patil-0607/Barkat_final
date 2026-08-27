/**
 * Financial year helpers — preserved from renderer + main utils.
 * FY format: "2024-25" or "2024-2025"
 */

export function getCurrentFinancialYear(date = new Date()): string {
  const year = date.getFullYear()
  const month = date.getMonth() // 0-indexed
  // FY starts April 1
  if (month >= 3) {
    return `${year}-${String(year + 1).slice(-2)}`
  }
  return `${year - 1}-${String(year).slice(-2)}`
}

export function getNextFinancialYear(fy: string): string {
  const start = parseInt(fy.split('-')[0], 10)
  const nextStart = start + 1
  return `${nextStart}-${String(nextStart + 1).slice(-2)}`
}

export function compareFinancialYears(a: string, b: string): number {
  const aYear = parseInt(a.split('-')[0], 10)
  const bYear = parseInt(b.split('-')[0], 10)
  return aYear - bYear
}

export function isValidFinancialYear(fy: string): boolean {
  return /^\d{4}-(\d{2}|\d{4})$/.test(fy)
}

export function normalizeFinancialYear(fy: string): string {
  const parts = fy.trim().split('-')
  if (parts.length !== 2) return fy.trim()
  const start = parts[0].trim()
  let end = parts[1].trim()
  if (end.length === 4) end = end.slice(-2)
  return `${start}-${end}`
}
