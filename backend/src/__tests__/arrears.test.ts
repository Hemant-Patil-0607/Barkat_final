/** CHG3-013: arrears breakdown + source history calculators (Electron parity). */
jest.mock('../db/prisma', () => ({
  prisma: {
    maintenanceLetter: { findMany: jest.fn(), findUnique: jest.fn() },
    maintenanceRate: { findFirst: jest.fn() },
    payment: { aggregate: jest.fn() },
  },
}))

import { prisma } from '../db/prisma'
import { getArrearsBreakdownEntries, getSourceArrearsHistoryEntries } from '../services/letterService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>

// FY23 letter: final 1000, paid 400 → outstanding 600, no prior arrears.
// FY24 letter: final 2000, paid 2000 → settled (excluded).
// FY25 letter: final 3000, unpaid, arrears 500 (carry-forward marker).
const LETTERS = [
  { id: 1, financialYear: '2023-24', finalAmount: 1000, arrears: 0 },
  { id: 2, financialYear: '2024-25', finalAmount: 2000, arrears: 0 },
  { id: 3, financialYear: '2025-26', finalAmount: 3000, arrears: 500 },
]
const PAID: Record<number, number> = { 1: 400, 2: 2000, 3: 0 }

beforeEach(() => {
  jest.clearAllMocks()
  P.maintenanceLetter.findMany.mockResolvedValue(LETTERS)
  P.payment.aggregate.mockImplementation((a: { where: { letterId: number } }) =>
    Promise.resolve({ _sum: { paymentAmount: PAID[a.where.letterId] ?? 0 } }),
  )
  P.maintenanceRate.findFirst.mockResolvedValue({ penaltyPercentage: 10 })
})

describe('CHG3-013 arrears breakdown (carry-forward rule)', () => {
  it('latest letter carries arrears → only that letter counts', async () => {
    const r = await getArrearsBreakdownEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r).toHaveLength(1)
    expect(r[0]).toEqual({ financial_year: '2025-26', amount: 3000, penalty: 300, total_with_penalty: 3300 })
  })

  it('no carry-forward marker → all outstanding letters count', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue(LETTERS.map((l) => ({ ...l, arrears: 0 })))
    const r = await getArrearsBreakdownEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r.map((e) => e.financial_year)).toEqual(['2023-24', '2025-26'])
    expect(r[0]).toEqual({ financial_year: '2023-24', amount: 600, penalty: 60, total_with_penalty: 660 })
  })

  it('settled letters excluded; empty when nothing outstanding', async () => {
    P.payment.aggregate.mockImplementation(() => Promise.resolve({ _sum: { paymentAmount: 999999 } }))
    const r = await getArrearsBreakdownEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r).toEqual([])
  })

  it('only letters before the target FY count', async () => {
    const r = await getArrearsBreakdownEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2024-25' })
    expect(r.map((e) => e.financial_year)).toEqual(['2023-24'])
  })

  it('falls back to provided penalty when no rate row exists', async () => {
    P.maintenanceRate.findFirst.mockResolvedValue(null)
    const r = await getArrearsBreakdownEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27', fallbackPenalty: 5 })
    expect(r[0].penalty).toBe(150)
    expect(r[0].total_with_penalty).toBe(3150)
  })
})

describe('CHG3-013 source history (complement rule)', () => {
  it('carry-forward marker → history excludes the latest letter', async () => {
    const r = await getSourceArrearsHistoryEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r.map((e) => e.financial_year)).toEqual(['2023-24'])
  })

  it('no marker → history equals full outstanding set', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue(LETTERS.map((l) => ({ ...l, arrears: 0 })))
    const r = await getSourceArrearsHistoryEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r.map((e) => e.financial_year)).toEqual(['2023-24', '2025-26'])
  })

  it('single outstanding letter → history is [latest]', async () => {
    P.maintenanceLetter.findMany.mockResolvedValue([LETTERS[2]])
    const r = await getSourceArrearsHistoryEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r).toHaveLength(1)
    expect(r[0].financial_year).toBe('2025-26')
  })

  it('empty when nothing outstanding', async () => {
    P.payment.aggregate.mockImplementation(() => Promise.resolve({ _sum: { paymentAmount: 999999 } }))
    const r = await getSourceArrearsHistoryEntries({ projectId: 1, unitId: 9, targetFinancialYear: '2026-27' })
    expect(r).toEqual([])
  })
})
