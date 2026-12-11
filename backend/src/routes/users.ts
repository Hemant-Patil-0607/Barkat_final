import { Router } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { validateBody } from '../middleware/validate'
import * as userService from '../services/userService'

const router = Router()
router.use(authenticate)

/**
 * I2 — every user-directory call is made with the caller's effective scope:
 * which projects (and therefore which people) the caller may see.
 */
function scopeOf(req: {
  user?: { id: string; isPlatformAdmin: boolean; projectIds: number[] | null }
}) {
  const user = req.user!
  return { userId: user.id, isPlatformAdmin: user.isPlatformAdmin, projectIds: user.projectIds }
}

router.get('/', requirePermission('users:read'), async (req, res, next) => {
  try {
    res.json(await userService.listUsers(scopeOf(req)))
  } catch (e) {
    next(e)
  }
})

router.get('/roles', requirePermission('users:read'), async (_req, res, next) => {
  try {
    res.json(await userService.listRoles())
  } catch (e) {
    next(e)
  }
})

router.get('/permissions', requirePermission('users:read'), async (_req, res, next) => {
  try {
    res.json(await userService.listPermissions())
  } catch (e) {
    next(e)
  }
})

router.get('/:id', requirePermission('users:read'), async (req, res, next) => {
  try {
    res.json(await userService.getUserById(String(req.params.id), scopeOf(req)))
  } catch (e) {
    next(e)
  }
})

const createSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  phone: z.string().optional(),
  roleIds: z.array(z.string()).min(1),
  projectIds: z.array(z.number()).optional()
})

router.post(
  '/',
  requirePermission('users:write'),
  validateBody(createSchema),
  async (req, res, next) => {
    try {
      const user = await userService.createUser(req.body, scopeOf(req))
      res.status(201).json(user)
    } catch (e) {
      next(e)
    }
  }
)

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional(),
  isActive: z.boolean().optional(),
  roleIds: z.array(z.string()).optional(),
  projectIds: z.array(z.number()).optional()
})

router.patch(
  '/:id',
  requirePermission('users:write'),
  validateBody(updateSchema),
  async (req, res, next) => {
    try {
      res.json(await userService.updateUser(String(req.params.id), req.body, scopeOf(req)))
    } catch (e) {
      next(e)
    }
  }
)

router.delete('/:id', requirePermission('users:delete'), async (req, res, next) => {
  try {
    await userService.deleteUser(String(req.params.id), scopeOf(req))
    res.json({ success: true })
  } catch (e) {
    next(e)
  }
})

export default router
