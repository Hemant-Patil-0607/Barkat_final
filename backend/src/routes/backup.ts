import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as backupService from '../services/backupService'

const router = Router()
router.use(authenticate)

router.post('/', requirePermission('backup:write'), async (req, res, next) => {
  try {
    const result = await backupService.createCloudBackup(req.user!.id)
    res.status(201).json(result)
  } catch (e) { next(e) }
})

router.get('/', requirePermission('backup:read'), async (req, res, next) => {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 20
    res.json(await backupService.listBackups(limit))
  } catch (e) { next(e) }
})

router.post('/:id/verify', requirePermission('backup:read'), async (req, res, next) => {
  try { res.json(await backupService.verifyBackup(req.params.id)) } catch (e) { next(e) }
})

export default router
