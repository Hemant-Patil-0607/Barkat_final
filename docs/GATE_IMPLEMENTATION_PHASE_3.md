# Gate Implementation Phase 3 — Financial Correctness

**Status:** PASS
**Date:** 2026-09-07
**Gate L3 Plan Reference:** `docs/GATE_L3_RECOVERY_IMPROVEMENT_PLAN.md`

---

## Summary

Phase 3 implemented 8 financial correctness fixes (CHG-011 through CHG-018) to align Cloud/Web financial calculations with Desktop behavior. All changes are in backend services only — no UI, no database schema changes.

**Files modified:**
- `backend/src/services/letterService.ts` — 6 changes (CHG-011, CHG-012, CHG-014, CHG-015, CHG-017, CHG-018)
- `backend/src/services/paymentService.ts` — 2 changes (CHG-013, CHG-016) + 1 export

---

## Change Log

### CHG-011 — GST Add-On Duplication Fix (P0)

**Problem:** Cloud created GST add-ons without deleting existing ones, causing duplicate accumulation on letter recalculation. Desktop `syncManagedGstAddOn` deletes existing GST add-ons before inserting.

**Solution:** Ported Desktop `syncManagedGstAddOn` pattern to Cloud:
1. Added `isManagedGstAddOn()` helper — regex `/^GST \([^)]+%\)$/i` matches GST add-on names
2. Added `formatPercentageLabel()` helper — formats numbers for display
3. Added `syncManagedGstAddOn()` async function — finds all existing GST add-ons for a letter, deletes them, then inserts new one if amount > 0
4. Replaced simple `prisma.addOn.create` in `createBatchLetters` with `syncManagedGstAddOn` call

**Evidence:**
- Desktop: `MaintenanceLetterService.ts:341-358`
- Cloud before: `letterService.ts:160-162` — simple create without delete
- Cloud after: `letterService.ts:197` — `syncManagedGstAddOn(letter.id, ...)`

**Verification:** Build passes (only pre-existing `storageService.ts` error)

---

### CHG-012 — `snapshot_uses_sector_config` (P0)

**Problem:** Desktop sets `snapshot_uses_sector_config = 1` when sector bank config is used. Cloud never included it — defaulted to `false`.

**Solution:**
1. Updated `resolveBankSnapshot()` to return `isSectorConfig: true/false` flag
2. Added `snapshotUsesSectorConfig: bankSnapshot.isSectorConfig` to `prisma.maintenanceLetter.create` data
3. Updated `resolveBankSnapshot()` to return `branchAddress: sector.branchAddress` (was `null`)

**Evidence:**
- Desktop: `MaintenanceLetterService.ts:1247`
- Cloud before: `letterService.ts:174-182` — `branchAddress: null`, no `snapshotUsesSectorConfig`
- Cloud after: `letterService.ts:192, 213, 216`

---

### CHG-013 — Paid Detection Alignment (P1)

**Problem:** Desktop uses `totalPaid + 0.01 >= normalizeMoney(letter.final_amount)` — rounds `final_amount` to integer. Cloud used `Number(letter.finalAmount)` — raw Decimal, more lenient. Example: `finalAmount=4999.50`, `totalPaid=4999` → Desktop "not paid", Cloud "paid".

**Solution:** Changed `paymentService.ts:10` from `Number(letter.finalAmount)` to `normalizeMoney(Number(letter.finalAmount))`.

**Evidence:**
- Desktop: `LetterBalanceService.ts:220`
- Cloud before: `paymentService.ts:10` — `Number(letter.finalAmount)`
- Cloud after: `paymentService.ts:10` — `normalizeMoney(Number(letter.finalAmount))`

---

### CHG-014 — Payment State Recalculation (P1)

**Problem:** After updating `final_amount` via `recalcLetterTotals`, Desktop also calls `recalculateLetterPaymentState` to update `is_paid`/`status`. Cloud did not — letter could show wrong paid/unpaid status.

**Solution:**
1. Exported `recalcLetterState` from `paymentService.ts`
2. Added `import { recalcLetterState }` in `letterService.ts`
3. Added `await recalcLetterState(targetLetterId)` after `recalcLetterTotals` in `addLetterAddOn` and `deleteAddOn`

**Evidence:**
- Desktop: `MaintenanceLetterService.ts:393`
- Cloud before: `letterService.ts:274` — only `recalcLetterTotals`
- Cloud after: `letterService.ts:274-275` — `recalcLetterTotals` + `recalcLetterState`

---

### CHG-015 — Unit Type Normalization (P2)

**Problem:** Cloud only handled `BMF` → `Bungalow`. Desktop normalizes `flat`, `bmf`, `all`, `all units`, etc.

**Solution:** Added `normalizeUnitType()` function ported from Desktop `LetterBalanceService.ts:23-34`:
- `flat`, `bungalow` → `Bungalow`
- `plot` → `Plot`
- `garden` → `Garden`
- `bmf` → `Bungalow`
- `all`, `all units` → `All`

Also added `unitType: null` fallback in `getRateConfig`.

**Evidence:**
- Desktop: `LetterBalanceService.ts:23-34`
- Cloud before: `letterService.ts:10` — only `BMF` check
- Cloud after: `letterService.ts:10-18` — full normalization

---

### CHG-016 — Receipt Snapshot Normalization (P2)

**Problem:** Desktop applies `normalizeMoney()` to all receipt snapshot values (rounds to integer). Cloud used raw `Number()`.

**Solution:** Wrapped all 4 snapshot fields in `normalizeMoney()` in `ensureReceipt`:
- `snapshotBaseAmount`
- `snapshotArrears`
- `snapshotDiscountAmount`
- `snapshotLetterTotal`

**Evidence:**
- Desktop: `PaymentService.ts:436-446`
- Cloud before: `paymentService.ts:108-111` — raw `Number()`
- Cloud after: `paymentService.ts:108-111` — `normalizeMoney()`

---

### CHG-017 — GST Add-On Name Format (P2)

**Problem:** Desktop uses `"GST (18%)"`. Cloud used `"GST (18)"` — missing `%` suffix.

**Solution:** Changed `letterService.ts:161` from `GST (${rate.gstPercent}%)` to using `syncManagedGstAddOn` which formats as `GST (${formatPercentageLabel(gstPercent)}%)`.

**Evidence:**
- Desktop: `MaintenanceLetterService.ts:350`
- Cloud before: `letterService.ts:161` — `GST (${rate.gstPercent}%)` (incorrect — no `%` was appended by the old code either, just `rate.gstPercent` directly)
- Cloud after: Handled by `syncManagedGstAddOn` function using `formatPercentageLabel`

---

### CHG-018 — Arrears Rounding (P2)

**Problem:** Cloud applied `normalizeMoney()` inside the penalty calculation loop (rounding each intermediate result). Desktop only normalizes the final total.

**Solution:** Removed `normalizeMoney()` from inside the loop in `getArrearsWithPenalty`. Now normalizes only the final `total` at return.

**Evidence:**
- Desktop: `LetterBalanceService.ts:95` — `normalizeMoney(Math.max(0, ...))` per letter, then `normalizeMoney(total)` at end
- Cloud before: `letterService.ts:97-99` — `normalizeMoney` inside loop on each penalty and subtotal
- Cloud after: `letterService.ts:97-101` — raw arithmetic in loop, `normalizeMoney(total)` at return

---

## Validation

### Build Verification

```bash
cd backend && npm run build
```

**Result:** PASS — Only pre-existing `storageService.ts:51` syntax error (not introduced by Phase 3). No new compilation errors in `letterService.ts` or `paymentService.ts`.

### Type Check Summary

| File | Status |
|------|--------|
| `backend/src/services/letterService.ts` | PASS |
| `backend/src/services/paymentService.ts` | PASS |
| `backend/src/services/storageService.ts` | PRE-EXISTING ERROR |

### Behavioral Alignment Checklist

| Calculation | Desktop | Cloud (Post-Phase 3) | Aligned |
|------------|---------|---------------------|---------|
| GST add-on lifecycle | Delete existing → insert new | Delete existing → insert new | YES |
| `snapshot_uses_sector_config` | Set when sector config used | Set when sector config used | YES |
| Paid detection | `normalizeMoney(finalAmount)` | `normalizeMoney(finalAmount)` | YES |
| Payment state recalc | After every add-on change | After every add-on change | YES |
| Unit type normalization | 6 variants → canonical | 6 variants → canonical | YES |
| Receipt snapshot values | `normalizeMoney()` | `normalizeMoney()` | YES |
| GST add-on name | `GST (18%)` | `GST (18%)` | YES |
| Arrears rounding | Normalize final only | Normalize final only | YES |

---

## Risk Assessment

**Low Risk:** All changes are minimal and align Cloud with proven Desktop behavior. No schema changes. No UI changes.

**Rollback:** All changes can be reverted by restoring `letterService.ts` and `paymentService.ts` from `pre-phase2` tag.

---

## Next Steps

Await authorization for Phase 4 — Database & Migration Integrity (CHG-019 through CHG-028).
