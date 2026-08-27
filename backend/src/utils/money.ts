/**
 * Money helpers — preserved from src/main/utils/money.ts
 * All financial values are rounded to whole rupees (normalizeMoney)
 * or to 2 decimal places (normalizeDecimal).
 */

export function normalizeMoney(value: unknown): number {
  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : 0

  if (!Number.isFinite(numericValue)) {
    return 0
  }

  return Math.round(numericValue)
}

export function normalizeDecimal(value: unknown, precision = 2): number {
  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : 0

  if (!Number.isFinite(numericValue)) {
    return 0
  }

  const factor = 10 ** precision
  return Math.round(numericValue * factor) / factor
}

export function isWholeMoneyNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
}

/**
 * Convert a Prisma Decimal (or string/number) to a plain number.
 */
export function decimalToNumber(value: unknown): number {
  if (value === null || value === undefined) return 0
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value) || 0
  // Prisma Decimal has toNumber()
  if (typeof value === 'object' && value !== null && 'toNumber' in (value as Record<string, unknown>)) {
    return (value as { toNumber(): number }).toNumber()
  }
  return Number(String(value)) || 0
}
