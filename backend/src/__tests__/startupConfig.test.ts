/** Startup configuration preflight — fail-closed production checks (no secrets logged). */
import { getIntegrationConfiguration, validateProductionConfiguration } from '../config/startupConfig'

const GOOD = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@h:5432/db',
  DIRECT_URL: 'postgresql://u:p@h:5432/db',
  AUTH_SECRET: 'x'.repeat(48),
  CORS_ORIGIN: 'https://app.example',
  FRONTEND_URL: 'https://app.example',
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_test',
  EMAIL_FROM: 'Barkat <no-reply@example.com>',
  BACKUP_ENCRYPTION_KEY: 'k'.repeat(32),
  R2_ACCOUNT_ID: 'acc',
  R2_ACCESS_KEY_ID: 'id',
  R2_SECRET_ACCESS_KEY: 'sec',
  R2_BUCKET: 'bucket',
  WHATSAPP_ACCESS_TOKEN: 'token',
  WHATSAPP_PHONE_NUMBER_ID: 'phone',
  WHATSAPP_APP_SECRET: 'app-secret',
}

describe('startup configuration preflight', () => {
  it('accepts a complete production configuration', () => {
    expect(validateProductionConfiguration(GOOD).errors).toEqual([])
  })

  it('rejects missing database and auth secret', () => {
    const r = validateProductionConfiguration({ ...GOOD, DATABASE_URL: undefined, AUTH_SECRET: undefined })
    expect(r.errors.join()).toMatch('DATABASE_URL is required')
    expect(r.errors.join()).toMatch('AUTH_SECRET is required')
  })

  it('rejects short or placeholder auth secrets', () => {
    expect(validateProductionConfiguration({ ...GOOD, AUTH_SECRET: 'short' }).errors.join()).toMatch('at least 32')
    expect(validateProductionConfiguration({ ...GOOD, AUTH_SECRET: 'change-me-change-me-change-me-change' }).errors.join()).toMatch('placeholder')
  })

  it('rejects a partially configured R2 or WhatsApp integration', () => {
    const r = validateProductionConfiguration({ ...GOOD, R2_SECRET_ACCESS_KEY: undefined, WHATSAPP_PHONE_NUMBER_ID: undefined })
    expect(r.errors.join()).toMatch('R2 configuration is incomplete')
    expect(r.errors.join()).toMatch('WhatsApp configuration is incomplete')
  })

  it('requires a Resend key when the Resend provider is selected', () => {
    const r = validateProductionConfiguration({ ...GOOD, RESEND_API_KEY: undefined })
    expect(r.errors.join()).toMatch('RESEND_API_KEY is required')
  })

  it('warns (not errors) when optional providers are absent', () => {
    const env = { ...GOOD, EMAIL_PROVIDER: 'log', R2_ACCOUNT_ID: undefined, R2_ACCESS_KEY_ID: undefined, R2_SECRET_ACCESS_KEY: undefined, WHATSAPP_ACCESS_TOKEN: undefined, WHATSAPP_PHONE_NUMBER_ID: undefined, WHATSAPP_APP_SECRET: undefined }
    const r = validateProductionConfiguration(env)
    expect(r.errors).toEqual([])
    expect(r.warnings.join()).toMatch('R2 is not configured')
    expect(r.warnings.join()).toMatch('WhatsApp is not configured')
  })

  it('reports integration status as booleans only', () => {
    const s = getIntegrationConfiguration({ DATABASE_URL: 'x', R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'k', WHATSAPP_ACCESS_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: 'p' })
    expect(s).toEqual({ database: true, storage: true, emailProvider: 'resend', emailConfigured: true, whatsapp: true, backupEncryption: false })
  })
})