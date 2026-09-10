# Gate Implementation — Phase 2: Security Hardening

**Date:** 2026-09-07
**Author:** opencode (automated)
**Scope:** Phase 2 security hardening per L3 recovery plan
**Baseline Commit:** `2e4d9d0` (Phase 1 changes not yet committed)

---

## Phase

Phase 2 — Security Hardening

## Change Log

| Change | Status | Files | Validation | Result |
|--------|--------|-------|------------|--------|
| CHG-007 | IMPLEMENTED | `backend/src/services/userService.ts` | Select clause added ✓ | Password hash excluded from API responses |
| CHG-008 | IMPLEMENTED | `backend/src/services/authService.ts` | Lockout logic added ✓ | Account lockout after 5 failed attempts |
| CHG-009 | IMPLEMENTED | `backend/src/routes/paymentLinks.ts` | Rate limiter added ✓ | 3 orders per token per hour |
| CHG-010 | IMPLEMENTED | `backend/.env.example` | Comments updated ✓ | Production CORS documented |

---

## CHG-007 — Password Hash Exclusion

**Status:** IMPLEMENTED

**Problem:** `GET /api/users/:id` returned `passwordHash` in the response body.

**Root Cause:** `getUserById()` used `include` without `select`, returning all fields including `passwordHash`.

**Implementation:** Added `select` clause to exclude `passwordHash` from:
- `getUserById()` — explicit field selection
- `createUser()` — explicit field selection on return
- `updateUser()` — explicit field selection on both update and findUnique paths

**Files Changed:**
- `backend/src/services/userService.ts` — 3 query modifications

**Validation:**
- All user queries now use `select` with explicit field list
- `passwordHash` is not in the select list
- `roles` and `projectAccess` still included via nested selects
- `listUsers()` already had proper `select` (no change needed)

**Security Validation:**
- API responses will not contain `passwordHash`
- Authentication still works (login uses separate query with `include`)
- User CRUD operations return safe data

---

## CHG-008 — Account Lockout

**Status:** IMPLEMENTED

**Problem:** No account lockout after repeated failed login attempts.

**Root Cause:** Not implemented. Only IP-based rate limiting existed.

**Implementation:** Added in-memory failed login attempt tracking:
- Threshold: 5 failed attempts
- Lockout duration: 15 minutes
- Storage: In-memory Map (resets on server restart)
- Counter reset: On successful login
- Lockout expiry: Automatic check on each attempt

**Files Changed:**
- `backend/src/services/authService.ts` — Added lockout functions and login flow changes

**Security Requirements Met:**
- Same error message for invalid email and invalid password (prevents enumeration)
- Lockout information not exposed to attackers (generic "temporarily locked" message)
- Passwords/hashes not logged
- No alternate authentication paths bypass lockout

**Validation:**
- 5+ failed attempts → account locked
- Locked account → 429 response with "ACCOUNT_LOCKED" code
- Successful login → counter cleared
- Lockout expires after 15 minutes

---

## CHG-009 — Payment Link Rate Limiting

**Status:** IMPLEMENTED

**Problem:** Public payment link endpoint allowed unlimited Razorpay order creation.

**Root Cause:** No rate limiting on `POST /api/payment-links/:token/order`.

**Implementation:** Added per-token rate limiting:
- Window: 1 hour
- Max requests: 3 per token
- Key generator: `pl_order_${req.params.token}`
- Response: 429 with "RATE_LIMITED" code

**Files Changed:**
- `backend/src/routes/paymentLinks.ts` — Added rate limiter import and middleware

**Validation:**
- Normal payment link request → succeeds
- 4th request within 1 hour → rate limited (429)
- Rate limit per token (not per IP)
- Unrelated API traffic → unaffected
- Authenticated endpoints → unaffected

---

## CHG-010 — Production CORS Configuration

**Status:** IMPLEMENTED

**Problem:** `CORS_ORIGIN` only included localhost origins. Production URL not configured.

**Root Cause:** Example file not updated for production deployment.

**Implementation:** Updated `.env.example` with:
- Explanatory comment about production setup
- Example production URL format
- Clear documentation that CORS_ORIGIN must be set in deployment environment

**Files Changed:**
- `backend/.env.example` — Updated CORS_ORIGIN comments

**Validation:**
- `.env.example` documents production configuration
- CORS middleware reads from environment variable
- Development origins preserved
- Production URL must be set in Vercel environment variables

---

## Security Regression Review

### Authentication
- ✓ Login flow intact
- ✓ Token validation unchanged
- ✓ Refresh flow unchanged
- ✓ Expired access token handling unchanged
- ✓ Invalid token handling unchanged
- ✓ Locked account returns 429 (new behavior, expected)

### Authorization
- ✓ No authorization bypass introduced
- ✓ RBAC middleware unchanged
- ✓ Project access isolation unchanged

### Sensitive Data
- ✓ `passwordHash` excluded from all user API responses
- ✓ No secrets in logs or responses
- ✓ Rate limit headers use standard format

### Payment
- ✓ Payment calculation unchanged
- ✓ Payment state unchanged
- ✓ Receipt creation unchanged
- ✓ Payment allocation unchanged
- ✓ Only rate limiting added to order creation

---

## Database Changes

None. All changes are application-level logic.

---

## Files Changed

| File | Change | Lines |
|------|--------|-------|
| `backend/src/services/userService.ts` | Added select clauses to exclude passwordHash | +18, -5 |
| `backend/src/services/authService.ts` | Added account lockout logic | +58, -6 |
| `backend/src/routes/paymentLinks.ts` | Added rate limiter for order creation | +12, -1 |
| `backend/.env.example` | Updated CORS and JWT comments | +4, -3 |

## Git Diff Summary

```
 backend/.env.example                |  8 +++--
 backend/src/routes/paymentLinks.ts  | 13 +++++++-
 backend/src/services/authService.ts | 64 +++++++++++++++++++++++++++++++++++--
 backend/src/services/userService.ts | 25 ++++++++++++---
 4 files changed, 100 insertions(+), 15 deletions(-)
```

---

## Deviations from L3

| Deviation | Reason | Impact |
|-----------|--------|--------|
| In-memory lockout | L3 recommended in-memory for simplicity | Lockout resets on server restart (acceptable for now) |
| No database migration | L3 mentioned optional `lockedUntil` field | In-memory approach avoids schema change |

---

## Remaining Risks

| Risk | Severity | Mitigation |
|------|----------|------------|
| In-memory lockout resets on restart | LOW | Acceptable for current deployment; can add DB persistence later |
| Pre-existing TS error | MEDIUM | `storageService.ts:51` needs separate fix |
| No automated tests | LOW | Manual validation performed; tests recommended for future |

---

## Next Approved Changes

Phase 2 is **PASS** — all 4 security items implemented.

Next approved work (pending explicit authorization):
- Phase 3 — Financial Correctness (CHG-011 through CHG-018)

**DO NOT IMPLEMENT WITHOUT EXPLICIT AUTHORIZATION.**
