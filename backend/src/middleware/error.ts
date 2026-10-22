import type { Request, Response, NextFunction } from 'express'

export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export function notFound(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'Route not found', 'NOT_FOUND'))
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code ?? 'ERROR',
    })
    return
  }

  // Malformed client body (body-parser JSON SyntaxError, QAB-1): a client
  // input error must be a clean 400 — never an unhandled 500. Sanitized, no
  // parse internals or stack exposure. Accepts both the express-4
  // `type: 'entity.parse.failed'` shape and the body-parser SyntaxError shape
  // (status 400 + attached body content).
  const bodyParserError = err as { type?: string; status?: number; body?: unknown }
  if (bodyParserError.type === 'entity.parse.failed' ||
      (err instanceof SyntaxError && bodyParserError.status === 400 && bodyParserError.body !== undefined)) {
    res.status(400).json({ error: 'Malformed request body', code: 'INVALID_JSON' })
    return
  }

  // Prisma known errors
  if (err && typeof err === 'object' && 'code' in err) {
    const prismaCode = (err as { code: string }).code
    if (prismaCode === 'P2002') {
      res.status(409).json({ error: 'Duplicate entry', code: 'CONFLICT' })
      return
    }
    if (prismaCode === 'P2025') {
      res.status(404).json({ error: 'Record not found', code: 'NOT_FOUND' })
      return
    }
  }

  console.error('[ERROR]', err)
  const message = process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message
  res.status(500).json({ error: message, code: 'INTERNAL_ERROR' })
}
