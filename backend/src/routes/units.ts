import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as unitService from '../services/unitService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('units:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await unitService.listUnits(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

router.get('/:id', requirePermission('units:read'), async (req, res, next) => {
  try { res.json(await unitService.getUnitById(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/', requirePermission('units:write'), async (req, res, next) => {
  try { res.status(201).json(await unitService.createUnit(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('units:write'), async (req, res, next) => {
  try { res.json(await unitService.updateUnit(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('units:delete'), async (req, res, next) => {
  try { await unitService.deleteUnit(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

router.post('/bulk-delete', requirePermission('units:delete'), async (req, res, next) => {
  try { await unitService.bulkDeleteUnits(req.body.ids ?? req.body, req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

export default router
