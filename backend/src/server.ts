import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

import pinoHttp from 'pino-http'
import { logger } from './utils/logger'
import { runStartupPreflight } from './config/startupConfig'
import { prisma } from './db/prisma'
import { processDueRetries } from './services/whatsappService'
import { platformScope, runWithTenantScope } from './tenant/context'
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
import whatsappRoutes, { whatsappPublicRouter } from './routes/whatsapp'
import backupRoutes from './routes/backup'
import addonTemplateRoutes from './routes/addonTemplates'
import filesRoutes from './routes/files'
import databaseRoutes from './routes/database'
import tenancyRoutes from './routes/tenancy'

const app = express()

// Structured logging (redacts secrets via logger.ts)
app.use(pinoHttp({ logger }))

// Security headers
app.use(helmet())

// CORS
const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true
  })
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
  message: { error: 'Too many login attempts, try again later', code: 'RATE_LIMITED' }
})
app.use('/api/auth/login', authLimiter)
app.use('/api/auth/refresh', authLimiter)

// General rate limiting
// PRA-9 (readiness audit): gateway webhooks are exempt from the per-IP limiter —
// their delivery is triggered by the provider at unpredictable times and is
// protected by HMAC signature verification, not by IP throttling.
app.use(
  rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
    // An office shares one NAT IP and the web console issues ~15-25 API calls
    // per screen (lists, counts, settings). The previous 100/15min budget was
    // exhausted by a handful of page loads and locked real staff out with 429s
    // (observed during integration testing). 1000/15min (~66/min sustained) still
    // bounds abuse while leaving generous headroom; env-tunable per deployment.
    max: Number(process.env.RATE_LIMIT_MAX_REQUESTS ?? 1000),
    standardHeaders: true,
    legacyHeaders: false,
    // Operational probes must never be throttled: an orchestrator or load
    // balancer hitting /api/health/ready every few seconds would otherwise
    // exhaust the per-IP budget and be told the service is unhealthy (429),
    // while a real 503 below is the only genuine readiness failure.
    skip: (req) =>
      req.path.startsWith('/api/webhooks') ||
      req.path.startsWith('/api/whatsapp/webhook') ||
      req.path === '/health' ||
      req.path === '/api/health' ||
      req.path === '/api/health/ready'
  })
)

// Public WhatsApp webhook (no auth — Meta HMAC signature is the authentication).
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

// PRA-8 (readiness audit): readiness check — actually reaches the database.
// /health stays static/fast for infra probes; /api/health/ready reflects "can
// the product serve real data right now".
app.get('/api/health/ready', async (_req, res) => {
  try {
    // The probe is a system actor with no tenant of its own, so it runs in a
    // platform scope — the same connection and the same role the app uses.
    await runWithTenantScope(platformScope('readiness'), () => prisma.$queryRaw`SELECT 1`)
    res.json({ status: 'ready', database: 'up', timestamp: new Date().toISOString() })
  } catch {
    res
      .status(503)
      .json({ status: 'unavailable', database: 'down', timestamp: new Date().toISOString() })
  }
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
app.use('/api/tenancy', tenancyRoutes)

// 404 + error handler
app.use(notFound)
app.use(errorHandler)

const PORT = Number(process.env.PORT ?? 3000)

if (process.env.NODE_ENV !== 'test') {
  // Fail fast on broken production configuration, and report which optional
  // providers are configured without printing any secret values.
  runStartupPreflight()
  app.listen(PORT, () => {
    console.log(`[BARKAT API] Listening on http://localhost:${PORT}`)
    console.log(`[BARKAT API] Health: http://localhost:${PORT}/health`)
  })
  if (process.env.WHATSAPP_RETRY_WORKER_ENABLED !== 'false') {
    const timer = setInterval(
      () => {
        // The worker is a system actor: it retries messages for every society,
        // so it runs in a platform scope rather than a caller's.
        void runWithTenantScope(platformScope('whatsapp-retry-worker'), () => processDueRetries())
      },
      Number(process.env.WHATSAPP_RETRY_INTERVAL_MS ?? 60000)
    )
    timer.unref()
  }
}

export default app
