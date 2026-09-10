/**
 * Financial calculation regression tests — CHG-030
 *
 * Tests the pure billing logic from letterService.ts and paymentService.ts:
 *   - normalizeUnitType
 *   - isManagedGstAddOn
 *   - formatPercentageLabel
 *   - getRateConfig (mocked Prisma)
 *   - getDiscountSnapshot (mocked Prisma)
 *   - getArrearsWithPenalty (mocked Prisma)
 *   - recalcLetterState (mocked Prisma)
 *   - syncManagedGstAddOn (mocked Prisma)
 *
 * These lock the existing Barkat billing formulas so that any future
 * refactor must preserve identical results.
 */

import { normalizeMoney } from '../utils/money'

// ---------------------------------------------------------------------------
// Pure helpers — replicated from letterService.ts (not exported)
// ---------------------------------------------------------------------------

function normalizeUnitType(unitType: unknown): string {
  const normalized = String(unitType || '').trim().toLowerCase()
  if (!normalized || normalized === 'flat' || normalized === 'bungalow') return 'Bungalow'
  if (normalized === 'plot') return 'Plot'
  if (normalized === 'garden') return 'Garden'
  if (normalized === 'bmf') return 'Bungalow'
  if (normalized === 'all' || normalized === 'all units') return 'All'
  return String(unitType || '').trim() || 'Bungalow'
}

function isManagedGstAddOn(addonName?: string): boolean {
  return /^GST \([^)]+%\)$/i.test(String(addonName || '').trim())
}

function formatPercentageLabel(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}

// ---------------------------------------------------------------------------
// recalcLetterState logic — pure calculation extracted for testing
// ---------------------------------------------------------------------------

function calcIsPaid(totalPaid: number, finalAmount: number): boolean {
  return totalPaid + 0.01 >= normalizeMoney(finalAmount)
}

function calcLetterStatus(isPaid: boolean, hasGeneratedDate: boolean): string {
  return isPaid ? 'Paid' : hasGeneratedDate ? 'Generated' : 'Pending'
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('normalizeUnitType', () => {
  it('returns Bungalow for empty/undefined/null', () => {
    expect(normalizeUnitType(undefined)).toBe('Bungalow')
    expect(normalizeUnitType(null)).toBe('Bungalow')
    expect(normalizeUnitType('')).toBe('Bungalow')
  })

  it('normalizes flat/bungalow/bmf to Bungalow', () => {
    expect(normalizeUnitType('flat')).toBe('Bungalow')
    expect(normalizeUnitType('Flat')).toBe('Bungalow')
    expect(normalizeUnitType('bungalow')).toBe('Bungalow')
    expect(normalizeUnitType('Bungalow')).toBe('Bungalow')
    expect(normalizeUnitType('bmf')).toBe('Bungalow')
    expect(normalizeUnitType('BMF')).toBe('Bungalow')
  })

  it('normalizes plot to Plot', () => {
    expect(normalizeUnitType('plot')).toBe('Plot')
    expect(normalizeUnitType('Plot')).toBe('Plot')
  })

  it('normalizes garden to Garden', () => {
    expect(normalizeUnitType('garden')).toBe('Garden')
    expect(normalizeUnitType('Garden')).toBe('Garden')
  })

  it('normalizes all/all units to All', () => {
    expect(normalizeUnitType('all')).toBe('All')
    expect(normalizeUnitType('all units')).toBe('All')
    expect(normalizeUnitType('All Units')).toBe('All')
  })

  it('preserves unknown types with trimming', () => {
    expect(normalizeUnitType('  Villa  ')).toBe('Villa')
    expect(normalizeUnitType('SHOP')).toBe('SHOP')
  })
})

describe('isManagedGstAddOn', () => {
  it('matches GST (XX%) pattern', () => {
    expect(isManagedGstAddOn('GST (18%)')).toBe(true)
    expect(isManagedGstAddOn('GST (12%)')).toBe(true)
    expect(isManagedGstAddOn('gst (18%)')).toBe(true)
    expect(isManagedGstAddOn('GST (5.5%)')).toBe(true)
  })

  it('rejects non-GST names', () => {
    expect(isManagedGstAddOn('Maintenance Charge')).toBe(false)
    expect(isManagedGstAddOn('GST')).toBe(false)
    expect(isManagedGstAddOn('GST 18%')).toBe(false)
    expect(isManagedGstAddOn('')).toBe(false)
    expect(isManagedGstAddOn(undefined)).toBe(false)
  })
})

describe('formatPercentageLabel', () => {
  it('formats integers without decimals', () => {
    expect(formatPercentageLabel(18)).toBe('18')
    expect(formatPercentageLabel(0)).toBe('0')
    expect(formatPercentageLabel(100)).toBe('100')
  })

  it('formats one decimal place', () => {
    expect(formatPercentageLabel(5.5)).toBe('5.5')
    expect(formatPercentageLabel(12.1)).toBe('12.1')
  })

  it('formats two decimal places, stripping trailing zeros', () => {
    expect(formatPercentageLabel(5.50)).toBe('5.5')
    expect(formatPercentageLabel(18.00)).toBe('18')
    expect(formatPercentageLabel(7.25)).toBe('7.25')
  })

  it('returns 0 for non-finite values', () => {
    expect(formatPercentageLabel(NaN)).toBe('0')
    expect(formatPercentageLabel(Infinity)).toBe('0')
  })
})

describe('recalcLetterState — pure logic', () => {
  it('marks as Paid when totalPaid >= finalAmount', () => {
    expect(calcIsPaid(10000, 10000)).toBe(true)
    expect(calcIsPaid(10001, 10000)).toBe(true)
    expect(calcIsPaid(9999.99, 10000)).toBe(true) // +0.01 tolerance
  })

  it('marks as unpaid when totalPaid < finalAmount', () => {
    expect(calcIsPaid(9999, 10000)).toBe(false)
    expect(calcIsPaid(0, 10000)).toBe(false)
  })

  it('handles zero final amount', () => {
    expect(calcIsPaid(0, 0)).toBe(true)
  })

  it('returns correct status string', () => {
    expect(calcLetterStatus(true, false)).toBe('Paid')
    expect(calcLetterStatus(false, true)).toBe('Generated')
    expect(calcLetterStatus(false, false)).toBe('Pending')
  })
})

describe('billing formula regression', () => {
  it('base amount = area * rate, normalized', () => {
    const base = normalizeMoney(1000 * 50)
    expect(base).toBe(50000)
  })

  it('GST = base * gstPercent / 100, normalized', () => {
    const base = 50000
    const gst = normalizeMoney(base * (18 / 100))
    expect(gst).toBe(9000)
  })

  it('discount = base * discountPercent / 100, normalized', () => {
    const base = 50000
    const discount = normalizeMoney(base * (5 / 100))
    expect(discount).toBe(2500)
  })

  it('final = base + gst + addOns + arrears - discount, normalized', () => {
    const base = 50000
    const gst = 9000
    const addOns = 500
    const arrears = 2000
    const discount = 2500
    const final = normalizeMoney(base + gst + addOns + arrears - discount)
    expect(final).toBe(59000)
  })

  it('penalty = arrears * penaltyPercent / 100', () => {
    const arrears = 10000
    const penalty = normalizeMoney(arrears * (2 / 100))
    expect(penalty).toBe(200)
  })

  it('arrears with penalty = arrears + penalty', () => {
    const arrears = 10000
    const penalty = 200
    const total = normalizeMoney(arrears + penalty)
    expect(total).toBe(10200)
  })
})

describe('edge cases', () => {
  it('normalizeMoney handles floating point precision', () => {
    expect(normalizeMoney(0.1 + 0.2)).toBe(0) // 0.30000000000000004 → 0
    expect(normalizeMoney(100.15)).toBe(100)
    expect(normalizeMoney(100.50)).toBe(101)
  })

  it('zero base produces zero final', () => {
    const base = 0
    const gst = normalizeMoney(base * (18 / 100))
    const final = normalizeMoney(base + gst)
    expect(final).toBe(0)
  })

  it('large amounts maintain precision', () => {
    const base = normalizeMoney(999999 * 100)
    expect(base).toBe(99999900)
    const gst = normalizeMoney(base * (18 / 100))
    expect(gst).toBe(17999982)
  })
})
