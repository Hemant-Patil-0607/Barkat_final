import {
  getCurrentFinancialYear,
  getNextFinancialYear,
  compareFinancialYears,
  isValidFinancialYear,
  normalizeFinancialYear,
} from '../utils/financialYear'

describe('getCurrentFinancialYear', () => {
  it('returns FY starting in same year when month >= April', () => {
    expect(getCurrentFinancialYear(new Date('2024-04-01'))).toBe('2024-25')
    expect(getCurrentFinancialYear(new Date('2024-06-15'))).toBe('2024-25')
    expect(getCurrentFinancialYear(new Date('2024-12-31'))).toBe('2024-25')
  })
  it('returns FY starting in previous year when month < April', () => {
    expect(getCurrentFinancialYear(new Date('2024-03-31'))).toBe('2023-24')
    expect(getCurrentFinancialYear(new Date('2024-01-15'))).toBe('2023-24')
  })
})

describe('getNextFinancialYear', () => {
  it('increments FY', () => {
    expect(getNextFinancialYear('2024-25')).toBe('2025-26')
    expect(getNextFinancialYear('2023-24')).toBe('2024-25')
  })
})

describe('compareFinancialYears', () => {
  it('compares correctly', () => {
    expect(compareFinancialYears('2023-24', '2024-25')).toBeLessThan(0)
    expect(compareFinancialYears('2024-25', '2024-25')).toBe(0)
    expect(compareFinancialYears('2025-26', '2024-25')).toBeGreaterThan(0)
  })
})

describe('isValidFinancialYear', () => {
  it('validates format', () => {
    expect(isValidFinancialYear('2024-25')).toBe(true)
    expect(isValidFinancialYear('2024-2025')).toBe(true)
    expect(isValidFinancialYear('2024')).toBe(false)
    expect(isValidFinancialYear('24-25')).toBe(false)
    expect(isValidFinancialYear('')).toBe(false)
  })
})

describe('normalizeFinancialYear', () => {
  it('normalizes 4-digit end year to 2-digit', () => {
    expect(normalizeFinancialYear('2024-2025')).toBe('2024-25')
  })
  it('preserves 2-digit end year', () => {
    expect(normalizeFinancialYear('2024-25')).toBe('2024-25')
  })
  it('trims whitespace', () => {
    expect(normalizeFinancialYear(' 2024-25 ')).toBe('2024-25')
  })
})
