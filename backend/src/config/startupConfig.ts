/**
 * Startup configuration preflight (credential-independent).
 *
 * Validates that a production process never boots with broken core
 * configuration or a partially configured integration. Values are never
 * logged: only booleans/status labels. Missing optional providers are
 * warnings because the application fails closed for them at call time.
 */
import { logger } from '../utils/logger'

export type EnvLike = Record<string, string | undefined>

const PLACEHOLDER_SECRET = /change[-_]?me|dev[-_]?secret|example|placeholder/i

export interface IntegrationConfiguration {
  database: boolean
  storage: boolean
  emailProvider: string
  emailConfigured: boolean
  whatsapp: boolean
  backupEncryption: boolean
}

export function getIntegrationConfiguration(env: EnvLike = process.env): IntegrationConfiguration {
  const r2 = Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY)
  const whatsapp = Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID)
  const emailProvider = (env.EMAIL_PROVIDER ?? 'log').trim().toLowerCase() || 'log'
  return {
    database: Boolean(env.DATABASE_URL),
    storage: r2,
    emailProvider,
    emailConfigured: emailProvider === 'resend' ? Boolean(env.RESEND_API_KEY) : true,
    whatsapp,
    backupEncryption: Boolean(env.BACKUP_ENCRYPTION_KEY),
  }
}

export interface StartupValidation {
  errors: string[]
  warnings: string[]
}

export function validateProductionConfiguration(env: EnvLike = process.env): StartupValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const status = getIntegrationConfiguration(env)

  if (!env.DATABASE_URL) errors.push('DATABASE_URL is required')
  if (!env.DIRECT_URL) warnings.push('DIRECT_URL is not set; migrations may fall back to DATABASE_URL')

  const secret = env.AUTH_SECRET ?? ''
  if (!secret) errors.push('AUTH_SECRET is required')
  else if (secret.length < 32) errors.push('AUTH_SECRET must be at least 32 characters')
  else if (PLACEHOLDER_SECRET.test(secret)) errors.push('AUTH_SECRET is still a placeholder value')

  const backupKey = env.BACKUP_ENCRYPTION_KEY
  if (backupKey && backupKey.length < 16) errors.push('BACKUP_ENCRYPTION_KEY must be at least 16 characters')

  if (status.emailProvider !== 'log' && status.emailProvider !== 'resend') {
    errors.push('EMAIL_PROVIDER must be "resend" or "log"')
  }
  if (status.emailProvider === 'resend' && !status.emailConfigured) {
    errors.push('RESEND_API_KEY is required when EMAIL_PROVIDER=resend')
  }
  if (status.emailProvider === 'log') warnings.push('EMAIL_PROVIDER=log; password-reset emails are not delivered')

  const r2Any = Boolean(env.R2_ACCOUNT_ID || env.R2_ACCESS_KEY_ID || env.R2_SECRET_ACCESS_KEY)
  if (r2Any && !status.storage) errors.push('R2 configuration is incomplete (account id, access key, secret)')
  if (!status.storage) warnings.push('R2 is not configured; uploads, cloud backups and signed URLs return 503')

  const waAny = Boolean(env.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_APP_SECRET)
  if (waAny && !status.whatsapp) errors.push('WhatsApp configuration is incomplete (token, phone number id)')
  if (!status.whatsapp) warnings.push('WhatsApp is not configured; sends return 503 and webhooks are rejected')
  if (status.whatsapp && !env.WHATSAPP_APP_SECRET) warnings.push('WHATSAPP_APP_SECRET is not set; webhook signatures cannot be verified')

  if (!env.CORS_ORIGIN) warnings.push('CORS_ORIGIN is not set; defaulting to http://localhost:5173')
  if (!env.FRONTEND_URL && !env.PUBLIC_URL) warnings.push('FRONTEND_URL/PUBLIC_URL is not set; password-reset links cannot be built')
  if (status.storage && !status.backupEncryption) warnings.push('BACKUP_ENCRYPTION_KEY is not set; cloud backups are stored unencrypted')

  return { errors, warnings }
}

/**
 * Run at process startup. In production, broken core configuration aborts
 * boot (after logging the sanitized reason list). In development/test it only
 * logs status so local work is never blocked by absent provider credentials.
 */
export function runStartupPreflight(env: EnvLike = process.env): void {
  const { errors, warnings } = validateProductionConfiguration(env)
  const status = getIntegrationConfiguration(env)
  const production = env.NODE_ENV === 'production'
  const payload = { production, integration: status, errors, warnings }
  if (production && errors.length > 0) {
    logger.error(payload, 'startup configuration is invalid')
    throw new Error('Invalid production configuration: ' + errors.join('; '))
  }
  logger.info(payload, 'startup configuration checked')
}