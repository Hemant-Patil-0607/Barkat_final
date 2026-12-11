import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission, requirePlatformAdmin } from '../middleware/rbac'
import * as backupService from '../services/backupService'

const router = Router()
router.use(authenticate)

// Read-only integrity audit (CHG3-011) — orphan scan, no writes.
router.get(
  '/integrity',
  requirePermission('settings:read'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      res.json(await backupService.checkIntegrity())
    } catch (e) {
      next(e)
    }
  }
)

// Orphan cleanup (CHG3-011) — requires explicit { confirm: true }.
// Safety backup best-effort, single transaction, audit logged.
router.post(
  '/repair',
  requirePermission('settings:write'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      const confirm = req.body?.confirm === true
      res.json(await backupService.repairDatabase(confirm, req.user!.id))
    } catch (e) {
      next(e)
    }
  }
)

export default router
