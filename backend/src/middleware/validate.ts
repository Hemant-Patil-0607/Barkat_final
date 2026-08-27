import type { Request, Response, NextFunction } from 'express'
import { z, ZodError } from 'zod'

export function validateBody(schema: z.ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      req.body = schema.parse(req.body)
      next()
    } catch (err) {
      if (err instanceof ZodError) {
        res400(_res, err)
        return
      }
      next(err)
    }
  }
}

export function validateQuery(schema: z.ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const parsed = schema.parse(req.query)
      // Merge parsed (coerced) values back
      Object.assign(req.query, parsed)
      next()
    } catch (err) {
      if (err instanceof ZodError) {
        res400(_res, err)
        return
      }
      next(err)
    }
  }
}

function res400(res: Response, err: ZodError): void {
  res.status(400).json({
    error: 'Validation failed',
    code: 'VALIDATION_ERROR',
    details: err.errors.map((e) => ({ path: e.path.join('.'), message: e.message })),
  })
}
