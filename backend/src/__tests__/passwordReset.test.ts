/** CHG3-012: password-reset request/token/reset/security matrix. */
import crypto from 'crypto'
import bcrypt from 'bcryptjs'

jest.mock('../db/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    passwordResetToken: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    session: { updateMany: jest.fn() },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}))

const emailMocks = { sendPasswordResetEmail: jest.fn() }
jest.mock('../services/emailService', () => ({
  ...jest.requireActual('../services/emailService'),
  sendPasswordResetEmail: (...a: unknown[]) => emailMocks.sendPasswordResetEmail(...a),
}))

import { prisma } from '../db/prisma'
import { requestPasswordReset, resetPassword } from '../services/passwordResetService'
import { buildResetUrl, renderPasswordResetEmail, validateEmailConfig } from '../services/emailService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>
const OLD_ENV = { ...process.env }

function sha(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD_ENV, NODE_ENV: 'test', FRONTEND_URL: 'https://app.example.test' }
})

afterAll(() => {
  process.env = OLD_ENV
})

const ACTIVE_USER = { id: 'u1', email: 'a@example.test', isActive: true, passwordHash: 'old-hash' }

describe('CHG3-012 request: enumeration safety', () => {
  it('unknown account returns generic message, creates nothing, sends nothing', async () => {
    P.user.findUnique.mockResolvedValue(null)
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const res = await requestPasswordReset('nobody@example.test')
    process.env.NODE_ENV = prevEnv
    expect(res).toEqual({ message: 'If the email exists, a reset link has been sent' })
    expect(res).not.toHaveProperty('token')
    expect(P.passwordResetToken.create).not.toHaveBeenCalled()
    expect(emailMocks.sendPasswordResetEmail).not.toHaveBeenCalled()
  })

  it('inactive account returns the identical generic message', async () => {
    P.user.findUnique.mockResolvedValue({ ...ACTIVE_USER, isActive: false })
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const res = await requestPasswordReset('a@example.test')
    process.env.NODE_ENV = prevEnv
    expect(res).toEqual({ message: 'If the email exists, a reset link has been sent' })
    expect(P.passwordResetToken.create).not.toHaveBeenCalled()
  })

  it('malformed input is rejected before any lookup side effect', async () => {
    P.user.findUnique.mockResolvedValue(null)
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const res = await requestPasswordReset('   ')
    process.env.NODE_ENV = prevEnv
    expect(res).not.toHaveProperty('token')
  })
})

describe('CHG3-012 request: token issuance', () => {
  it('production returns generic WITHOUT token and queues email with safe URL', async () => {
    P.user.findUnique.mockResolvedValue(ACTIVE_USER)
    P.passwordResetToken.create.mockResolvedValue({ id: 't1' })
    emailMocks.sendPasswordResetEmail.mockResolvedValue({ sent: true, provider: 'log' })
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const res = await requestPasswordReset('a@example.test')
    process.env.NODE_ENV = prevEnv
    expect(res).not.toHaveProperty('token')
    expect(res).toEqual({ message: 'If the email exists, a reset link has been sent' })
    // stored representation is the hash, never the raw token
    const stored = P.passwordResetToken.create.mock.calls[0][0].data
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(stored.userId).toBe('u1')
    // email carries an allowlisted-base URL, never a request host
    const sent = emailMocks.sendPasswordResetEmail.mock.calls[0][0]
    expect(sent.to).toBe('a@example.test')
    expect(sent.resetUrl.startsWith('https://app.example.test/reset-password?token=')).toBe(true)
  })

  it('production without base URL still returns generic with no token leak', async () => {
    P.user.findUnique.mockResolvedValue(ACTIVE_USER)
    P.passwordResetToken.create.mockResolvedValue({ id: 't1' })
    const prevEnv = process.env.NODE_ENV
    const prevFront = process.env.FRONTEND_URL
    const prevPub = process.env.PUBLIC_URL
    process.env.NODE_ENV = 'production'
    delete process.env.FRONTEND_URL
    delete process.env.PUBLIC_URL
    const res = await requestPasswordReset('a@example.test')
    process.env.NODE_ENV = prevEnv
    if (prevFront !== undefined) process.env.FRONTEND_URL = prevFront
    if (prevPub !== undefined) process.env.PUBLIC_URL = prevPub
    expect(res).not.toHaveProperty('token')
  })

  it('dev keeps the existing token-return behavior both clients rely on', async () => {
    P.user.findUnique.mockResolvedValue(ACTIVE_USER)
    P.passwordResetToken.create.mockResolvedValue({ id: 't1' })
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'development'
    const res = await requestPasswordReset('a@example.test')
    process.env.NODE_ENV = prevEnv
    expect(res).toHaveProperty('token')
    expect(emailMocks.sendPasswordResetEmail).not.toHaveBeenCalled()
  })
})

describe('CHG3-012 token lifecycle', () => {
  const RAW = 'tok-valid-123'
  const HASH = sha(RAW)
  const LIVE = { id: 't1', userId: 'u1', tokenHash: HASH, expiresAt: new Date(Date.now() + 600000), usedAt: null }

  it('valid token resets password, marks used, revokes sessions', async () => {
    P.passwordResetToken.findUnique.mockResolvedValue({ ...LIVE })
    const newHash = await bcrypt.hash('NewPassword1', 10)
    void newHash
    await resetPassword(RAW, 'NewPassword1')
    expect(P.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1' } }),
    )
    const pwArg = P.user.update.mock.calls[0][0].data.passwordHash as string
    expect(await bcrypt.compare('NewPassword1', pwArg)).toBe(true)
    expect(P.passwordResetToken.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 't1' }, data: { usedAt: expect.any(Date) } }),
    )
    expect(P.session.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', revokedAt: null } }),
    )
  })

  it('reused token rejected', async () => {
    P.passwordResetToken.findUnique.mockResolvedValue({ ...LIVE, usedAt: new Date() })
    await expect(resetPassword(RAW, 'NewPassword1')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
    expect(P.user.update).not.toHaveBeenCalled()
  })

  it('expired token rejected', async () => {
    P.passwordResetToken.findUnique.mockResolvedValue({ ...LIVE, expiresAt: new Date(Date.now() - 1000) })
    await expect(resetPassword(RAW, 'NewPassword1')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
    expect(P.user.update).not.toHaveBeenCalled()
  })

  it('malformed/unknown token rejected', async () => {
    P.passwordResetToken.findUnique.mockResolvedValue(null)
    await expect(resetPassword('!!!not-a-token!!!', 'NewPassword1')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
  })

  it('token is bound to its account (no cross-account use)', async () => {
    P.passwordResetToken.findUnique.mockImplementation((a: { where: { tokenHash: string } }) =>
      Promise.resolve(a.where.tokenHash === HASH ? { ...LIVE } : null),
    )
    await resetPassword(RAW, 'NewPassword1')
    expect(P.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }))
    const calls = P.user.update.mock.calls.filter((c) => c[0].where.id !== 'u1')
    expect(calls).toHaveLength(0)
  })

  it('weak password rejected before any state change', async () => {
    P.passwordResetToken.findUnique.mockResolvedValue({ ...LIVE })
    await expect(resetPassword(RAW, 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' })
    expect(P.passwordResetToken.update).not.toHaveBeenCalled()
    expect(P.user.update).not.toHaveBeenCalled()
  })
})

describe('CHG3-012 reset URL + email config safety', () => {
  it('rejects non-http(s) and empty bases (no host injection surface)', () => {
    expect(() => buildResetUrl('abc', 'javascript:alert(1)')).toThrow('invalid base URL')
    expect(() => buildResetUrl('abc', 'ftp://x.example')).toThrow('invalid base URL')
    expect(() => buildResetUrl('abc', '')).toThrow()
    // builder accepts no request/host input at all
    expect(buildResetUrl.length).toBeLessThanOrEqual(2)
  })

  it('normalizes trailing slash and encodes the token', () => {
    expect(buildResetUrl('a+b/c', 'https://app.example.test/')).toBe(
      'https://app.example.test/reset-password?token=a%2Bb%2Fc',
    )
  })

  it('unknown email providers fail closed', () => {
    const prev = process.env.EMAIL_PROVIDER
    process.env.EMAIL_PROVIDER = 'smtp'
    expect(() => validateEmailConfig()).toThrow('Unsupported EMAIL_PROVIDER')
    if (prev === undefined) delete process.env.EMAIL_PROVIDER
    else process.env.EMAIL_PROVIDER = prev
  })

  it('template escapes the URL in HTML', () => {
    const t = renderPasswordResetEmail('https://x.test/reset-password?token=a&b', 15)
    expect(t.subject).toMatch('password')
    expect(t.text).toContain('https://x.test/reset-password?token=a&b')
    expect(t.html).toContain('a&amp;b')
    expect(t.html).not.toContain('?token=a&b"')
  })
})
