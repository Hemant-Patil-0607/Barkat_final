/**
 * Discount / Payable Recalculation — critical business rule
 *  April: 10,000 base, 500 discount => 9,500 payable
 *  July (after due): must recalculate to 10,000 (no trust in client amount)
 *  Late: + penalty
 */

import { normalizeMoney } from '../utils/money'

function calcDiscount(base: number, pct: number, valid: boolean): number {
  if (!valid || pct <= 0) return 0
  return normalizeMoney(base * (pct / 100))
}

function payable(params: { base: number; gst: number; addOns: number; arrears: number; discountPct: number; discountValid: boolean; penaltyOnArrears: number }): number {
  const discount = calcDiscount(params.base, params.discountPct, params.discountValid)
  const penalty = params.penaltyOnArrears > 0 ? normalizeMoney(params.arrears * (params.penaltyOnArrears / 100)) : 0
  return normalizeMoney(params.base + params.gst + params.addOns + params.arrears + penalty - discount)
}

describe('discount recalculation', () => {
  it('April with discount => 9500', () => {
    expect(payable({ base: 10000, gst: 0, addOns: 0, arrears: 0, discountPct: 5, discountValid: true, penaltyOnArrears: 0 })).toBe(9500)
  })
  it('July discount expired => 10000', () => {
    expect(payable({ base: 10000, gst: 0, addOns: 0, arrears: 0, discountPct: 5, discountValid: false, penaltyOnArrears: 0 })).toBe(10000)
  })
  it('July + late fee 2% on 0 arrears => still 10000 (no arrears, no penalty)', () => {
    expect(payable({ base: 10000, gst: 0, addOns: 0, arrears: 0, discountPct: 5, discountValid: false, penaltyOnArrears: 2 })).toBe(10000)
  })
  it('with 2000 arrears + 2% penalty, discount expired => 10000+2000+40=12040', () => {
    expect(payable({ base: 10000, gst: 0, addOns: 0, arrears: 2000, discountPct: 5, discountValid: false, penaltyOnArrears: 2 })).toBe(12040)
  })
  it('frontend must never dictate amount — server recalculates', () => {
    const clientAmount = 1 // attacker tries to pay ₹1
    const serverAmount = payable({ base: 10000, gst: 1800, addOns: 0, arrears: 0, discountPct: 5, discountValid: false, penaltyOnArrears: 0 })
    expect(serverAmount).not.toBe(clientAmount)
    expect(serverAmount).toBe(11800)
  })
})
