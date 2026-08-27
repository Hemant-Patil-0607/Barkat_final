import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as letterService from '../services/letterService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('letters:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await letterService.listLetters(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

router.get('/:id', requirePermission('letters:read'), async (req, res, next) => {
  try { res.json(await letterService.getLetterById(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/batch', requirePermission('letters:write'), async (req, res, next) => {
  try { res.json(await letterService.createBatchLetters(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('letters:write'), async (req, res, next) => {
  try { res.json(await letterService.updateLetter(Number(req.params.id), req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('letters:delete'), async (req, res, next) => {
  try { await letterService.deleteLetter(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

router.post('/bulk-delete', requirePermission('letters:delete'), async (req, res, next) => {
  try { await letterService.bulkDeleteLetters(req.body.ids ?? req.body, req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

// Add-ons
router.get('/:id/addons', requirePermission('letters:read'), async (req, res, next) => {
  try { res.json(await letterService.getLetterAddOns(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/addons', requirePermission('letters:write'), async (req, res, next) => {
  try { res.status(201).json(await letterService.addLetterAddOn(req.body, req.user!.projectIds)) } catch (e) { next(e) }
})

router.delete('/addons/:id', requirePermission('letters:write'), async (req, res, next) => {
  try { await letterService.deleteAddOn(Number(req.params.id), req.user!.projectIds); res.json({ success: true }) } catch (e) { next(e) }
})

export default router
