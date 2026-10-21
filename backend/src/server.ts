import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

import pinoHttp from 'pino-http'
import { logger } from './utils/logger'
import { errorHandler, notFound } from './middleware/error'
import authRoutes from './routes/auth'
import userRoutes from './routes/users'
import projectRoutes from './routes/projects'
import unitRoutes from './routes/units'
import letterRoutes from './routes/letters'
import rateRoutes from './routes/rates'
import paymentRoutes from './routes/payments'
import reportRoutes from './routes/reports'
import settingRoutes from './routes/settings'
import paymentLinkRoutes from './routes/paymentLinks'
import webhookRoutes from './routes/webhooks'
import whatsappRoutes, { whatsappPublicRouter } from './routes/whatsapp'
import backupRoutes from './routes/backup'
import addonTemplateRoutes from './routes/addonTemplates'
import filesRoutes from './routes/files'
import databaseRoutes from './routes/database'

const app = express()

// Structured logging (redacts secrets via logger.ts)
app.use(pinoHttp({ logger }))

// Security headers
app.use(helmet())

// CORS
const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim())
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  }),
)

// Stricter rate limiting for auth
// Brute-force guard. Defaults: 10 attempts / 15 min. Env-tunable for staging/E2E
// because token *refreshes* also consume attempts — behind one office IP a few
// active users can exhaust the default window with only legitimate traffic.
const authLimiter = rateLimit({
  windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  max: Number(process.env.AUTH_RATE_LIMIT_MAX_REQUESTS ?? 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts, try again later', code: 'RATE_LIMITED' },
})
app.use('/api/auth/login', authLimiter)
app.use('/api/auth/refresh', authLimiter)

// General rate limiting
app.use(
  rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
    max: Number(process.env.RATE_LIMIT_MAX_REQUESTS ?? 100),
    standardHeaders: true,
    legacyHeaders: false,
  }),
)

// Public webhooks (no auth) — mount before json parser and before rate-limit
app.use('/api/webhooks', webhookRoutes)
app.use('/api/whatsapp', whatsappPublicRouter)

app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true }))

// Health check (no auth)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', version: '1.0.0', timestamp: new Date().toISOString() })
})

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', version: '1.0.0', timestamp: new Date().toISOString() })
})

// API routes
app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/projects', projectRoutes)
app.use('/api/units', unitRoutes)
app.use('/api/letters', letterRoutes)
app.use('/api/rates', rateRoutes)
app.use('/api/payments', paymentRoutes)
app.use('/api/payment-links', paymentLinkRoutes)
app.use('/api/whatsapp', whatsappRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/settings', settingRoutes)
  app.use('/api/backups', backupRoutes)
  app.use('/api/addon-templates', addonTemplateRoutes)
  app.use('/api/files', filesRoutes)
  app.use('/api/database', databaseRoutes)

// 404 + error handler
app.use(notFound)
app.use(errorHandler)

const PORT = Number(process.env.PORT ?? 3000)

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`[BARKAT API] Listening on http://localhost:${PORT}`)
    console.log(`[BARKAT API] Health: http://localhost:${PORT}/health`)
  })
}

export default app
