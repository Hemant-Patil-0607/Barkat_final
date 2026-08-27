import pino from 'pino'

const isDev = process.env.NODE_ENV !== 'production'

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (isDev ? 'debug' : 'info'),
  transport: isDev
    ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard' } }
    : undefined,
  redact: {
    paths: [
      'password',
      'currentPassword',
      'newPassword',
      'AUTH_SECRET',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'WHATSAPP_ACCESS_TOKEN',
      'R2_SECRET_ACCESS_KEY',
      'BACKUP_ENCRYPTION_KEY',
      '*.password',
      '*.token'
    ],
    remove: true
  }
})

export function logAuth(event: string, details: Record<string, unknown> = {}): void {
  logger.info({ event: `auth:${event}`, ...details })
}

export function logPayment(event: string, details: Record<string, unknown> = {}): void {
  logger.info({ event: `payment:${event}`, ...details })
}

export function logWebhook(event: string, details: Record<string, unknown> = {}): void {
  logger.info({ event: `webhook:${event}`, ...details })
}

export function logWhatsapp(event: string, details: Record<string, unknown> = {}): void {
  logger.info({ event: `whatsapp:${event}`, ...details })
}

export function logBackup(event: string, details: Record<string, unknown> = {}): void {
  logger.info({ event: `backup:${event}`, ...details })
}
