/**
 * Email service (CHG3-012) — provider-independent abstraction.
 *
 * No email provider is configured in this repository (no SMTP/API library,
 * no provider credentials, no provider decision in project docs). The only
 * supported driver is `log`, which records delivery intent WITHOUT the reset
 * token. Any other EMAIL_PROVIDER value fails closed with a clear error
 * instead of silently selecting an unapproved provider.
 *
 * Security rules enforced here:
 * - reset tokens never appear in logs, errors, or analytics
 * - reset URLs are built only from allowlisted environment base URLs
 *   (FRONTEND_URL, then PUBLIC_URL) — never from request hosts/headers
 */
import { logger } from '../utils/logger'

export interface PasswordResetEmail {
  to: string
  resetUrl: string
  expiresMinutes: number
}

export interface EmailSendResult {
  sent: boolean
  provider: string
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function renderPasswordResetEmail(resetUrl: string, expiresMinutes: number): { subject: string; text: string; html: string } {
  const subject = 'Reset your Barkat password'
  const text =
    `You requested a password reset for your Barkat account.\n\n` +
    `Reset your password using this link (expires in ${expiresMinutes} minutes):\n${resetUrl}\n\n` +
    `If you did not request this, ignore this message.`
  const safeUrl = escapeHtml(resetUrl)
  const html =
    `<p>You requested a password reset for your Barkat account.</p>` +
    `<p><a href="${safeUrl}">Reset your password</a> (expires in ${expiresMinutes} minutes).</p>` +
    `<p>If you did not request this, ignore this message.</p>`
  return { subject, text, html }
}

/**
 * Build the reset URL from an allowlisted base URL only.
 * Rejects non-http(s) bases and empty input (host/header injection safe by
 * construction: no request-derived host is ever accepted).
 */
export function buildResetUrl(token: string, baseUrl?: string): string {
  const base = (baseUrl ?? process.env.FRONTEND_URL ?? process.env.PUBLIC_URL ?? '').trim()
  if (!base) throw new Error('Password reset is not configured (FRONTEND_URL/PUBLIC_URL missing)')
  let parsed: URL
  try {
    parsed = new URL(base)
  } catch {
    throw new Error('Password reset is not configured (invalid base URL)')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Password reset is not configured (invalid base URL)')
  }
  const cleanBase = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/$/, '')}`
  return `${cleanBase}/reset-password?token=${encodeURIComponent(token)}`
}

export function getEmailProvider(): string {
  return (process.env.EMAIL_PROVIDER ?? 'log').trim().toLowerCase() || 'log'
}

/** Validate email configuration without sending. Throws on misconfiguration. */
export function validateEmailConfig(): { provider: string; from: string } {
  const provider = getEmailProvider()
  if (provider !== 'log') {
    throw new Error(
      `Unsupported EMAIL_PROVIDER "${provider}". No email provider is approved for this project yet; use "log".`,
    )
  }
  const from = (process.env.EMAIL_FROM ?? 'no-reply@localhost').trim()
  return { provider, from }
}

export async function sendPasswordResetEmail(email: PasswordResetEmail): Promise<EmailSendResult> {
  const { provider, from } = validateEmailConfig()
  const { subject } = renderPasswordResetEmail(email.resetUrl, email.expiresMinutes)
  // Log driver: delivery intent only. The reset URL (and token) MUST NOT be logged.
  logger.info({ to: email.to, subject, from, provider, expiresMinutes: email.expiresMinutes }, 'password reset email queued')
  return { sent: true, provider }
}
