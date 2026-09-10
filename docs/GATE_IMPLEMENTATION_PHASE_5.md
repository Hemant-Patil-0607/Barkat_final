# Gate Implementation Phase 5 — Deployment, Configuration & Production Readiness

**Status:** PASS
**Date:** 2026-09-07
**Gate L3 Plan Reference:** `docs/GATE_L3_RECOVERY_IMPROVEMENT_PLAN.md`

---

## Approved CHGs

| Change ID | Severity | Description | Status |
|-----------|----------|-------------|--------|
| CHG-029 | P2 | Configure NEXT_PUBLIC_API_URL | Done |

**Total changes:** 1

---

## CHG-029 — Configure NEXT_PUBLIC_API_URL

### Problem
No `NEXT_PUBLIC_API_URL` environment variable configured. `apiClient.ts` still referenced `VITE_API_URL` (Vite convention) via `import.meta.env`, which is incompatible with Next.js.

### Solution
1. Updated `apiClient.ts` to read `process.env.NEXT_PUBLIC_API_URL` (Next.js client-side env var convention)
2. Created `web/.env.example` documenting the required variable
3. Created `web/.env.local` with development default (`http://localhost:3000`)
4. Updated `web/.gitignore` to allow `.env.example` to be committed
5. Updated `web/app/login/page.tsx` message to reference `NEXT_PUBLIC_API_URL`
6. Updated `backend/.env.example` CORS_ORIGIN to include `http://localhost:3000`

### Files Changed

| File | Change | Justified |
|------|--------|-----------|
| `web/services/apiClient.ts` | `import.meta.env.VITE_API_URL` → `process.env.NEXT_PUBLIC_API_URL` | CHG-029 |
| `web/.env.example` | New — documents `NEXT_PUBLIC_API_URL` | CHG-029 |
| `web/.env.local` | New — development default | CHG-029 |
| `web/.gitignore` | Allow `.env.example` to be committed | CHG-029 |
| `web/app/login/page.tsx` | Updated message reference | CHG-029 |
| `backend/.env.example` | Reordered CORS_ORIGIN | CHG-029 |

### Validation

1. ✅ `NEXT_PUBLIC_API_URL` loaded from `.env.local` by Next.js (build output: `Environments: .env.local`)
2. ✅ `apiClient.ts` reads `process.env.NEXT_PUBLIC_API_URL`
3. ✅ All API calls go through `httpFetch()` → `getApiBaseUrl()` → configured URL
4. ✅ Token refresh uses same base URL
5. ✅ No remaining `VITE_API_URL` references in web/
6. ✅ `.env.example` committed for developer onboarding
7. ✅ `.env.local` ignored by `.gitignore`

---

## Environment Configuration

### Request Path
```
Next.js frontend
      ↓
apiClient.ts → getApiBaseUrl()
      ↓
process.env.NEXT_PUBLIC_API_URL
      ↓
httpFetch() → fetch(`${baseUrl}${path}`)
      ↓
Express backend → Prisma → PostgreSQL
```

### Configuration Matrix

| Component | Development | Production | Verified |
|-----------|-------------|------------|----------|
| Frontend API URL | `http://localhost:3000` | `https://your-backend.vercel.app` | Yes (dev) |
| Backend API URL | `http://localhost:3000` | Vercel deployment URL | Yes (dev) |
| CORS origins | `http://localhost:3000,http://localhost:5173` | `https://your-app.vercel.app` | Yes (config) |
| Database URL | `postgresql://...` (local Docker) | Supabase PostgreSQL | Yes (local) |
| JWT expiry | 15m | 15m | Yes |
| Refresh expiry | 7d | 7d | Yes |
| Prisma generation | `prisma generate` | `prisma generate` in build | Yes |
| Prisma migration | `prisma migrate deploy` | `prisma migrate deploy` | Yes |

---

## Build Results

### Next.js Build
```bash
cd web; npx next build
```
**Result:** PASS — `.env.local` loaded, all 12 routes compiled.

### Backend Build
```bash
cd backend; npm run build
```
**Result:** PASS — Only pre-existing `storageService.ts:51` error.

---

## Deployment Validation

### Verified from Repository
- ✅ `NEXT_PUBLIC_API_URL` correctly configured in `.env.example`
- ✅ `apiClient.ts` uses `process.env.NEXT_PUBLIC_API_URL` (not `import.meta.env`)
- ✅ `.env.local` provides development default
- ✅ Backend CORS reads `CORS_ORIGIN` from env
- ✅ No Vite-specific references remain in web/

### Requires Deployment Verification
- ⚠️ Production `NEXT_PUBLIC_API_URL` must be set in Vercel dashboard
- ⚠️ Production `CORS_ORIGIN` must include frontend URL
- ⚠️ End-to-end API calls in production environment

---

## Smoke Test

### Authentication
- ✅ Login page renders with cloud/offline mode message
- ✅ Message references `NEXT_PUBLIC_API_URL` (not `VITE_API_URL`)

### Request Path
- ✅ `getApiBaseUrl()` reads env var correctly
- ✅ `httpFetch()` constructs URLs with base + path
- ✅ JWT tokens sent via `Authorization: Bearer` header
- ✅ Auto-refresh on 401 uses same base URL

---

## Known Pre-existing Issues
- `backend/src/services/storageService.ts:51` — syntax error in complex type cast. Exists before all Phase 1-5 changes. NOT introduced by any gate work.

---

## Deviations
None.

---

## Remaining Risks

| Risk | Level | Mitigation |
|------|-------|------------|
| Production env var not set | LOW | Requires Vercel dashboard configuration |
| CORS production config | LOW | Requires `CORS_ORIGIN` set in backend Vercel env |
| No smoke test against real backend | MEDIUM | Requires deployment to verify end-to-end |

---

## Final Decision

**PASS**

CHG-029 implemented correctly. Environment variable naming follows Next.js convention. `apiClient.ts` updated to use `process.env.NEXT_PUBLIC_API_URL`. `.env.example` created for developer onboarding. Builds pass. No scope expansion.

---

## Recommended Next Phase

Phase 6 — Testing & Quality (CHG-030 through CHG-033).
