/**
 * Regression tests for money helpers.
 * Preserved behavior from src/main/utils/money.ts — must not change.
 */
import { normalizeMoney, normalizeDecimal, isWholeMoneyNumber, decimalToNumber } from '../utils/money'

describe('normalizeMoney', () => {
  it('rounds to nearest rupee', () => {
    expect(normalizeMoney(100.4)).toBe(100)
    expect(normalizeMoney(100.5)).toBe(101)
    expect(normalizeMoney(100.6)).toBe(101)
  })

  it('handles string input', () => {
    expect(normalizeMoney('1500')).toBe(1500)
    expect(normalizeMoney('1500.6')).toBe(1501)
    expect(normalizeMoney('  200  ')).toBe(200)
    expect(normalizeMoney('')).toBe(0)
  })

  it('returns 0 for invalid input', () => {
    expect(normalizeMoney(null)).toBe(0)
    expect(normalizeMoney(undefined)).toBe(0)
    expect(normalizeMoney(NaN)).toBe(0)
    expect(normalizeMoney(Infinity)).toBe(0)
    expect(normalizeMoney('abc')).toBe(0)
  })

  it('handles zero and negative', () => {
    expect(normalizeMoney(0)).toBe(0)
    expect(normalizeMoney(-50.7)).toBe(-51)
  })

  it('handles large amounts', () => {
    expect(normalizeMoney(1000000.49)).toBe(1000000)
    expect(normalizeMoney(999999.5)).toBe(1000000)
  })
})

describe('normalizeDecimal', () => {
  it('rounds to 2 decimal places by default', () => {
    expect(normalizeDecimal(100.456)).toBe(100.46)
    expect(normalizeDecimal(100.454)).toBe(100.45)
  })

  it('supports custom precision', () => {
    expect(normalizeDecimal(100.456, 1)).toBe(100.5)
    expect(normalizeDecimal(100.456, 0)).toBe(100)
    expect(normalizeDecimal(100.456, 3)).toBe(100.456)
  })

  it('handles string input', () => {
    expect(normalizeDecimal('99.999')).toBe(100)
  })

  it('returns 0 for invalid input', () => {
    expect(normalizeDecimal(null)).toBe(0)
    expect(normalizeDecimal(NaN)).toBe(0)
  })
})

describe('isWholeMoneyNumber', () => {
  it('returns true for integers', () => {
    expect(isWholeMoneyNumber(100)).toBe(true)
    expect(isWholeMoneyNumber(0)).toBe(true)
  })
  it('returns false for non-integers', () => {
    expect(isWholeMoneyNumber(100.5)).toBe(false)
    expect(isWholeMoneyNumber(NaN)).toBe(false)
    expect(isWholeMoneyNumber('100')).toBe(false)
  })
})

describe('decimalToNumber', () => {
  it('converts numbers', () => {
    expect(decimalToNumber(42)).toBe(42)
  })
  it('converts strings', () => {
    expect(decimalToNumber('42.5')).toBe(42.5)
  })
  it('converts Prisma Decimal', () => {
    expect(decimalToNumber({ toNumber: () => 99.99 } as unknown as number)).toBe(99.99)
  })
  it('returns 0 for null/undefined', () => {
    expect(decimalToNumber(null)).toBe(0)
    expect(decimalToNumber(undefined)).toBe(0)
  })
})
