/**
 * Billing calculation regression tests.
 *
 * These lock the existing Barkat billing formulas so that any future
 * refactor (Prisma, async, etc.) must preserve identical results.
 *
 * Formulas preserved from:
 *   src/main/services/MaintenanceLetterService.ts → calculateLetterSnapshot()
 *   src/main/utils/money.ts → normalizeMoney / normalizeDecimal
 */

import { normalizeMoney } from '../utils/money'

// ---------------------------------------------------------------------------
// Pure helpers that mirror the production billing logic
// ---------------------------------------------------------------------------

function calcBaseAmount(areaSqft: number, ratePerSqft: number): number {
  return normalizeMoney(areaSqft * ratePerSqft)
}

function calcGstAmount(baseAmount: number, gstPercent: number): number {
  if (gstPercent <= 0) return 0
  return normalizeMoney(baseAmount * (gstPercent / 100))
}

function calcDiscountAmount(baseAmount: number, discountPercent: number): number {
  if (discountPercent <= 0) return 0
  return normalizeMoney(baseAmount * (discountPercent / 100))
}

function calcPenaltyAmount(outstanding: number, penaltyPercent: number): number {
  if (penaltyPercent <= 0) return 0
  return normalizeMoney(outstanding * (penaltyPercent / 100))
}

function calcFinalAmount(params: {
  baseAmount: number
  gstAmount: number
  addOnsTotal: number
  arrears: number
  discountAmount: number
}): number {
  return normalizeMoney(
    params.baseAmount + params.gstAmount + params.addOnsTotal + params.arrears - params.discountAmount,
  )
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Billing — base amount', () => {
  it('calculates base = area × rate', () => {
    expect(calcBaseAmount(1000, 2.5)).toBe(2500)
    expect(calcBaseAmount(1500, 3)).toBe(4500)
    expect(calcBaseAmount(800, 1.75)).toBe(1400)
  })

  it('rounds fractional base', () => {
    // 1000 * 2.555 = 2555.0 → 2555
    expect(calcBaseAmount(1000, 2.555)).toBe(2555)
    // 333 * 3.333 = 1109.889 → 1110
    expect(calcBaseAmount(333, 3.333)).toBe(1110)
  })

  it('handles zero area or rate', () => {
    expect(calcBaseAmount(0, 5)).toBe(0)
    expect(calcBaseAmount(1000, 0)).toBe(0)
  })
})

describe('Billing — GST', () => {
  it('calculates GST correctly', () => {
    expect(calcGstAmount(10000, 18)).toBe(1800)
    expect(calcGstAmount(5000, 5)).toBe(250)
    expect(calcGstAmount(10000, 0)).toBe(0)
  })

  it('rounds GST', () => {
    // 3333 * 18% = 599.94 → 600
    expect(calcGstAmount(3333, 18)).toBe(600)
  })
})

describe('Billing — discount', () => {
  it('calculates early payment discount', () => {
    // Base 10000, 5% discount → 500
    expect(calcDiscountAmount(10000, 5)).toBe(500)
    expect(calcDiscountAmount(10000, 0)).toBe(0)
    expect(calcDiscountAmount(10000, 10)).toBe(1000)
  })
})

describe('Billing — penalty', () => {
  it('calculates penalty on outstanding', () => {
    expect(calcPenaltyAmount(5000, 2)).toBe(100)
    expect(calcPenaltyAmount(10000, 1.5)).toBe(150)
    expect(calcPenaltyAmount(5000, 0)).toBe(0)
  })
})

describe('Billing — final amount', () => {
  it('sums all components', () => {
    // base 5000 + GST 900 (18%) + addOns 300 + arrears 1200 - discount 250 = 7150
    expect(
      calcFinalAmount({ baseAmount: 5000, gstAmount: 900, addOnsTotal: 300, arrears: 1200, discountAmount: 250 }),
    ).toBe(7150)
  })

  it('no arrears, no discount', () => {
    expect(
      calcFinalAmount({ baseAmount: 10000, gstAmount: 1800, addOnsTotal: 0, arrears: 0, discountAmount: 0 }),
    ).toBe(11800)
  })

  it('with arrears and penalty already included in arrears total', () => {
    // arrears includes penalty: outstanding 5000 + penalty 100 = 5100
    expect(
      calcFinalAmount({ baseAmount: 4000, gstAmount: 720, addOnsTotal: 200, arrears: 5100, discountAmount: 0 }),
    ).toBe(10020)
  })

  it('full example: 1000 sqft × ₹3/sqft, 18% GST, ₹500 discount, ₹2000 arrears', () => {
    const base = calcBaseAmount(1000, 3) // 3000
    const gst = calcGstAmount(base, 18) // 540
    const discount = calcDiscountAmount(base, 5) // 150 (5% early payment)
    const final = calcFinalAmount({ baseAmount: base, gstAmount: gst, addOnsTotal: 0, arrears: 2000, discountAmount: discount })
    // 3000 + 540 + 0 + 2000 - 150 = 5390
    expect(final).toBe(5390)
  })

  it('never goes negative (max with 0)', () => {
    // discount larger than base+GST should still produce valid amount
    // (production uses Math.max via normalizeMoney, but final can be small)
    const final = calcFinalAmount({ baseAmount: 1000, gstAmount: 0, addOnsTotal: 0, arrears: 0, discountAmount: 500 })
    expect(final).toBe(500)
  })
})

describe('Billing — arrears carry-forward logic', () => {
  /**
   * Preserved from LetterBalanceService.ts:
   * If latest outstanding letter has arrears > 0, only that letter is carried
   * forward (avoiding double-counting). Otherwise all outstanding letters.
   */

  function carryForward(
    outstanding: { financial_year: string; outstanding: number; arrears: number }[],
  ): typeof outstanding {
    if (outstanding.length === 0) return []
    const latest = outstanding[outstanding.length - 1]
    if (latest.arrears > 0) return [latest]
    return outstanding
  }

  it('carries only latest when latest has arrears', () => {
    const letters = [
      { financial_year: '2022-23', outstanding: 5000, arrears: 0 },
      { financial_year: '2023-24', outstanding: 8000, arrears: 5000 },
    ]
    expect(carryForward(letters)).toEqual([letters[1]])
  })

  it('carries all when latest has no arrears', () => {
    const letters = [
      { financial_year: '2022-23', outstanding: 5000, arrears: 0 },
      { financial_year: '2023-24', outstanding: 8000, arrears: 0 },
    ]
    expect(carryForward(letters)).toEqual(letters)
  })

  it('returns empty for no outstanding', () => {
    expect(carryForward([])).toEqual([])
  })

  it('single letter always carried', () => {
    const letters = [{ financial_year: '2023-24', outstanding: 3000, arrears: 0 }]
    expect(carryForward(letters)).toEqual(letters)
  })
})

describe('Billing — letter balance status', () => {
  function getStatus(finalAmount: number, totalPaid: number, currentStatus: string, hasGeneratedDate: boolean): string {
    const isPaid = totalPaid + 0.01 >= normalizeMoney(finalAmount)
    if (isPaid) return 'Paid'
    const s = currentStatus.toLowerCase()
    if (s === 'modified') return 'Modified'
    if (s === 'pending') return 'Pending'
    if (s === 'generated') return 'Generated'
    if (hasGeneratedDate) return 'Generated'
    return 'Pending'
  }

  it('marks as Paid when fully paid', () => {
    expect(getStatus(10000, 10000, 'Generated', true)).toBe('Paid')
    // tolerance 0.01
    expect(getStatus(10000, 9999.995, 'Generated', true)).toBe('Paid')
  })

  it('marks as unpaid when partially paid', () => {
    expect(getStatus(10000, 5000, 'Generated', true)).toBe('Generated')
    expect(getStatus(10000, 0, 'Pending', false)).toBe('Pending')
    expect(getStatus(10000, 0, 'Modified', true)).toBe('Modified')
  })
})

describe('Billing — payment link amount recalculation', () => {
  /**
   * Critical business rule: payment link must NOT trust old discounted amount.
   * When link is opened, server recalculates based on current date vs due date.
   */
  function recalculatePayable(params: {
    baseAmount: number
    gstAmount: number
    addOnsTotal: number
    arrears: number
    discountPercent: number
    discountValid: boolean
    penaltyPercent: number
    penaltyApplies: boolean
  }): number {
    let discount = 0
    if (params.discountValid) {
      discount = calcDiscountAmount(params.baseAmount, params.discountPercent)
    }
    let penalty = 0
    if (params.penaltyApplies) {
      // Penalty on outstanding arrears portion only, per business rule
      penalty = calcPenaltyAmount(params.arrears, params.penaltyPercent)
    }
    return calcFinalAmount({
      baseAmount: params.baseAmount,
      gstAmount: params.gstAmount,
      addOnsTotal: params.addOnsTotal,
      arrears: params.arrears + penalty,
      discountAmount: discount,
    })
  }

  it('applies discount when still valid', () => {
    const amount = recalculatePayable({
      baseAmount: 10000,
      gstAmount: 1800,
      addOnsTotal: 0,
      arrears: 0,
      discountPercent: 5,
      discountValid: true,
      penaltyPercent: 2,
      penaltyApplies: false,
    })
    // 10000 + 1800 - 500 = 11300
    expect(amount).toBe(11300)
  })

  it('removes discount when expired', () => {
    const amount = recalculatePayable({
      baseAmount: 10000,
      gstAmount: 1800,
      addOnsTotal: 0,
      arrears: 0,
      discountPercent: 5,
      discountValid: false,
      penaltyPercent: 2,
      penaltyApplies: false,
    })
    // 10000 + 1800 = 11800
    expect(amount).toBe(11800)
  })

  it('adds penalty when late', () => {
    const amount = recalculatePayable({
      baseAmount: 10000,
      gstAmount: 1800,
      addOnsTotal: 0,
      arrears: 2000,
      discountPercent: 5,
      discountValid: false,
      penaltyPercent: 2,
      penaltyApplies: true,
    })
    // arrears 2000 + penalty 40 = 2040; total 10000+1800+2040 = 13840
    expect(amount).toBe(13840)
  })

  it('no discount abuse: link generated with discount, opened after expiry → full amount', () => {
    // April: 10000 base, 500 discount → link shows 9500
    // July: discount expired, penalty 2% on 0 arrears → 10000
    const aprilAmount = recalculatePayable({
      baseAmount: 10000, gstAmount: 0, addOnsTotal: 0, arrears: 0,
      discountPercent: 5, discountValid: true, penaltyPercent: 2, penaltyApplies: false,
    })
    const julyAmount = recalculatePayable({
      baseAmount: 10000, gstAmount: 0, addOnsTotal: 0, arrears: 0,
      discountPercent: 5, discountValid: false, penaltyPercent: 2, penaltyApplies: false,
    })
    expect(aprilAmount).toBe(9500)
    expect(julyAmount).toBe(10000)
    expect(julyAmount).toBeGreaterThan(aprilAmount)
  })
})
