/**
 * QAB hardening: API error-contract + input-validation regressions.
 *
 * QAB-1  malformed JSON body        → clean 400 from the error handler
 * QAB-2  invalid batch project ref  → 400/404, never 500; unexpected DB
 *                                   failures still surface unchanged
 * QAB-3  tampered/corrupted JWT     → 401 from authenticate(), never 500
 * QAB-4  owner_name is required     → 400 on create/update (canonical rule:
 *                                   required by the UI form and import path)
 * QAB-5  bounded unit input         → length caps + control-char rejection;
 *                                   Unicode (emoji/Devanagari) preserved;
 *                                   SQL-lookalike unit numbers still accepted
 *                                   (Prisma parameterization is the boundary)
 */
jest.mock('../db/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    // I2b: authenticate() resolves the caller's tenant scope from the grant
    // and membership tables.
    userProjectAccess: { findMany: jest.fn(async () => []) },
    societyMembership: { findMany: jest.fn(async () => []) },
    project: { findUnique: jest.fn() },
    unit: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    maintenanceLetter: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() },
  },
}))

process.env.AUTH_SECRET = 'qab-hardening-test-secret'

import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../db/prisma'
import { AppError, errorHandler } from '../middleware/error'
import { authenticate } from '../middleware/auth'
import * as letterService from '../services/letterService'
import * as unitService from '../services/unitService'

const projectFind = prisma.project.findUnique as unknown as jest.Mock
const userFind = prisma.user.findUnique as unknown as jest.Mock
const unitFindUnique = prisma.unit.findUnique as unknown as jest.Mock
const unitFindMany = (prisma.unit as unknown as { findMany: jest.Mock }).findMany
const unitCreate = prisma.unit.create as unknown as jest.Mock
const unitUpdate = prisma.unit.update as unknown as jest.Mock

interface MockRes {
  statusCode: number
  body: unknown
  status: jest.Mock
  json: jest.Mock
}

function mkRes(): MockRes {
  const res = {
    statusCode: 0,
    body: null as unknown,
  } as unknown as MockRes
  res.status = jest.fn((c: number) => { res.statusCode = c; return res as unknown as Response })
  res.json = jest.fn((b: unknown) => { res.body = b; return res as unknown as Response })
  return res
}

const next = jest.fn() as jest.MockedFunction<NextFunction>

beforeEach(() => {
  jest.resetAllMocks()
})

describe('QAB-1 — errorHandler: malformed JSON body is a clean 400', () => {
  const malformedTypes = [
    ['express-4 entity.parse.failed shape', Object.assign(new SyntaxError('Unterminated string in JSON at position 87'), {
      status: 400,
      statusCode: 400,
      expose: true,
      type: 'entity.parse.failed',
      body: '{"bad":',
    })],
    ['body-parser SyntaxError shape (status 400 + attached body)', Object.assign(new SyntaxError('Unexpected token b in JSON at position 1'), {
      status: 400,
      expose: true,
      body: 'bare not json',
    })],
  ] as const

  for (const [label, malformed] of malformedTypes) {
    it(`${label} → 400 sanitized INVALID_JSON, no stack exposure`, () => {
      const res = mkRes()
      errorHandler(malformed, {} as Request, res as unknown as Response, next)
      expect(res.statusCode).toBe(400)
      expect(res.body).toEqual({ error: 'Malformed request body', code: 'INVALID_JSON' })
    })
  }

  it('unrelated SyntaxError (server failure) keeps the 500 INTERNAL_ERROR path', () => {
    const res = mkRes()
    errorHandler(new SyntaxError('boom in app code'), {} as Request, res as unknown as Response, next)
    expect(res.statusCode).toBe(500)
    expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR' })
  })

  it('AppError contracts pass through untouched (403 stays 403)', () => {
    const res = mkRes()
    errorHandler(new AppError(403, 'Access denied', 'FORBIDDEN'), {} as Request, res as unknown as Response, next)
    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'Access denied', code: 'FORBIDDEN' })
  })
})

describe('QAB-2 — createBatchLetters: invalid project refs fail fast, never 500', () => {
  it('snake_case body with nonexistent project → 404 NOT_FOUND (single where-lookup)', async () => {
    projectFind.mockResolvedValue(null)
    await expect(
      letterService.createBatchLetters({ project_id: 99999999, financial_year: '2026-27' } as never, null),
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND', message: 'Project not found' })
    expect(projectFind).toHaveBeenCalledTimes(1)
    expect(projectFind).toHaveBeenCalledWith({ where: { id: 99999999 } })
  })

  it('missing project reference entirely → 400, Prisma never invoked', async () => {
    await expect(
      letterService.createBatchLetters({ financialYear: '2026-27' } as never, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'project_id is required' })
    expect(projectFind).not.toHaveBeenCalled()
  })

  it('missing financial_year → 400, Prisma never invoked', async () => {
    await expect(
      letterService.createBatchLetters({ projectId: 1030 } as never, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'financial_year is required' })
    expect(projectFind).not.toHaveBeenCalled()
  })

  it('non-integer unitIds → 400 after project lookup', async () => {
    projectFind.mockResolvedValue({ id: 1030 })
    await expect(
      letterService.createBatchLetters({ projectId: 1030, financialYear: '2026-27', unitIds: [3, 'x' as never] }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'unitIds must be integers' })
  })

  it('camelCase body (UI contract) still accepted and reaches the letter loop', async () => {
    projectFind.mockResolvedValue({ id: 1030 })
    unitFindMany.mockResolvedValue([])
    await expect(
      letterService.createBatchLetters({ projectId: 1030, financialYear: '2026-27' }, null),
    ).resolves.toEqual({ created: 0, skipped: 0, ids: [] })
    expect(projectFind).toHaveBeenCalledWith({ where: { id: 1030 } })
  })

  it('actor scope check is preserved: foreign project → 403', async () => {
    await expect(
      letterService.createBatchLetters({ projectId: 1012, financialYear: '2026-27' }, [1030]),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' })
    expect(projectFind).not.toHaveBeenCalled()
  })

  it('unexpected database failure is NOT converted into a 400/404 contract', async () => {
    projectFind.mockRejectedValue(new Error('(provider) connection reset'))
    const caught: unknown = await letterService
      .createBatchLetters({ projectId: 1030, financialYear: '2026-27' }, null)
      .then(() => null, (e: unknown) => e)
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toBe('(provider) connection reset')
    expect((caught as { statusCode?: unknown }).statusCode).toBeUndefined()
  })
})

describe('QAB-3 — authenticate(): tampered/corrupted JWT is 401, never 500', () => {
  const SECRET = process.env.AUTH_SECRET as string
  const validToken = () =>
    jwt.sign({ sub: 'user-1', type: 'access' }, SECRET, { expiresIn: '15m' })
  const reqWith = (token: string) =>
    ({ headers: { authorization: `Bearer ${token}` } }) as unknown as Request
  const expectUnauthorized = (): void => {
    expect(next).toHaveBeenCalledTimes(1)
    const err = next.mock.calls[0][0] as unknown as AppError
    expect(err).toBeInstanceOf(AppError)
    expect(err.statusCode).toBe(401)
    expect(err.code).toBe('UNAUTHORIZED')
    // No internals leaked to the client contract
    expect(String(err.message)).toMatch(/invalid|expired/i)
  }

  it('tampered payload segment (invalid JSON) → 401 AppError (was: bare SyntaxError → 500)', async () => {
    const [h, , s] = validToken().split('.')
    await authenticate(reqWith(`${h}.x.${s}`), {} as Response, next)
    expectUnauthorized()
  })

  it('tampered signature with intact payload → 401', async () => {
    const [h, p] = validToken().split('.')
    await authenticate(reqWith(`${h}.${p}.AAAA`), {} as Response, next)
    expectUnauthorized()
  })

  it('expired token → 401', async () => {
    const expired = jwt.sign({ sub: 'user-1', type: 'access' }, SECRET, { expiresIn: '-1s' })
    await authenticate(reqWith(expired), {} as Response, next)
    expectUnauthorized()
  })

  it('malformed token string → 401 (behavior preserved)', async () => {
    await authenticate(reqWith('not-a-jwt'), {} as Response, next)
    expectUnauthorized()
  })

  it('valid token proceeds to the user lookup (behavior preserved)', async () => {
    // The scope resolution reads the grant and membership tables.
    ;(prisma.userProjectAccess.findMany as unknown as jest.Mock).mockResolvedValue([])
    ;(prisma.societyMembership.findMany as unknown as jest.Mock).mockResolvedValue([])
    userFind.mockResolvedValue({
      id: 'user-1',
      email: 'admin@barkat.local',
      name: 'Admin',
      isActive: true,
      roles: [],
      projectAccess: [],
    })
    await authenticate(reqWith(validToken()), {} as Response, next)
    expect(userFind).toHaveBeenCalledTimes(1)
    expect(next).toHaveBeenCalledWith()
    expect(next).not.toHaveBeenCalledWith(expect.anything())
  })
})

describe('QAB-4 — owner_name is required for direct unit writes', () => {
  it('missing owner_name → 400 owner_name is required, no Prisma write', async () => {
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-001', area_sqft: 1000 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'owner_name is required' })
    expect(unitCreate).not.toHaveBeenCalled()
  })

  it('blank owner_name (whitespace only) → 400', async () => {
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-001', owner_name: '   ', area_sqft: 1000 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'owner_name is required' })
  })

  it('valid owner name still creates (behavior preserved)', async () => {
    unitCreate.mockResolvedValue({ id: 1 })
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-001', owner_name: '  Arpit  ', area_sqft: 1000 }, null),
    ).resolves.toMatchObject({ id: 1 })
    expect(unitCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ ownerName: 'Arpit', unitNumber: 'QAT-001' }),
    })
  })

  it('updateUnit: blank owner_name → 400 owner_name cannot be blank', async () => {
    unitFindUnique.mockResolvedValue({ id: 9, projectId: 1030 })
    await expect(
      unitService.updateUnit(9, { owner_name: '   ' }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'owner_name cannot be blank' })
    expect(unitUpdate).not.toHaveBeenCalled()
  })
})

describe('QAB-5 — bounded unit input validation', () => {
  it('10,000-char owner_name → 400 (was: 201 unclamped)', async () => {
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-002', owner_name: 'A'.repeat(10000), area_sqft: 1000 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'owner_name must be at most 200 characters' })
    expect(unitCreate).not.toHaveBeenCalled()
  })

  it('owner_name with control characters → 400; legitimate Unicode/emoji preserved', async () => {
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-003', owner_name: 'Bad\u0000Name', area_sqft: 10 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'owner_name contains invalid control characters' })

    unitCreate.mockResolvedValue({ id: 54208 })
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'QAT-005', owner_name: '🌿 CEO अर्पित 👨‍👩‍👧‍👦', area_sqft: 10, unit_type: 'Plot' }, null),
    ).resolves.toMatchObject({ id: 54208 })
    expect(unitCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ ownerName: '🌿 CEO अर्पित 👨‍👩‍👧‍👦' }),
    })
  })

  it('unit_number at the 50-char cap is accepted; 51 chars is rejected', async () => {
    unitCreate.mockResolvedValue({ id: 2 })
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'A'.repeat(50), owner_name: 'OK', area_sqft: 1 }, null),
    ).resolves.toMatchObject({ id: 2 })
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: 'A'.repeat(51), owner_name: 'OK', area_sqft: 1 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'unit_number must be at most 50 characters' })
  })

  it('SQL-lookalike unit_number remains accepted (Prisma parameterization is the injection boundary)', async () => {
    unitCreate.mockResolvedValue({ id: 54207 })
    await expect(
      unitService.createUnit({ project_id: 1030, unit_number: "RT-101'); DROP TABLE units;--", owner_name: 'SQLi', area_sqft: 1 }, null),
    ).resolves.toMatchObject({ id: 54207 })
  })

  it('updateUnit enforces the same caps and rejects non-positive area', async () => {
    unitFindUnique.mockResolvedValue({ id: 9, projectId: 1030 })
    await expect(
      unitService.updateUnit(9, { owner_name: 'x'.repeat(201) }, null),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(
      unitService.updateUnit(9, { area_sqft: -5 }, null),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Valid area_sqft is required' })
    expect(unitUpdate).not.toHaveBeenCalled()
  })

  it('valid PATCH still flows through (behavior preserved)', async () => {
    unitFindUnique.mockResolvedValue({ id: 9, projectId: 1030 })
    unitUpdate.mockResolvedValue({ id: 9 })
    await expect(unitService.updateUnit(9, { owner_name: 'Renamed Owner' }, null)).resolves.toMatchObject({ id: 9 })
  })
})
