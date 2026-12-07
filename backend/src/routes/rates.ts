import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as rateService from '../services/rateService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('billing:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await rateService.listRates(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

router.get('/:id', requirePermission('billing:read'), async (req, res, next) => {
  try { res.json(await rateService.getRateById(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/', requirePermission('billing:write'), async (req, res, next) => {
  try { res.status(201).json(await rateService.createRate(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('billing:write'), async (req, res, next) => {
  try { res.json(await rateService.updateRate(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('billing:write'), async (req, res, next) => {
  try { await rateService.deleteRate(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

// Slabs — PRA-1: pass caller scope through to the service
router.get('/:rateId/slabs', requirePermission('billing:read'), async (req, res, next) => {
  try { res.json(await rateService.listSlabs(Number(req.params.rateId), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/:rateId/slabs', requirePermission('billing:write'), async (req, res, next) => {
  try { res.status(201).json(await rateService.addSlab(Number(req.params.rateId), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/slabs/:id', requirePermission('billing:write'), async (req, res, next) => {
  try { res.json(await rateService.updateSlab(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/slabs/:id', requirePermission('billing:write'), async (req, res, next) => {
  try { await rateService.deleteSlab(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

export default router
