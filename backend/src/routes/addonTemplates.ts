import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as addonTemplateService from '../services/addonTemplateService'

const router = Router()
router.use(authenticate)

// PRA-2 (readiness audit): every template call passes the caller's project scope.

router.get('/project/:projectId', requirePermission('projects:read'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.getProjectTemplates(Number(req.params.projectId), req.user!.projectIds))
  } catch (e) { next(e) }
})

router.get('/project/:projectId/enabled', requirePermission('projects:read'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.getEnabledTemplates(Number(req.params.projectId), req.user!.projectIds))
  } catch (e) { next(e) }
})

router.post('/', requirePermission('projects:write'), async (req, res, next) => {
  try {
    const projectId = Number(req.body?.project_id)
    if (!projectId) return res.status(400).json({ error: 'projectId required', code: 'VALIDATION_ERROR' })
    res.status(201).json(await addonTemplateService.createTemplate(req.body, req.user!.projectIds))
  } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.updateTemplate(Number(req.params.id), req.body, req.user!.projectIds))
  } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.deleteTemplate(Number(req.params.id), req.user!.projectIds)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/reorder', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.reorderTemplates(req.body.templates ?? req.body, req.user!.projectIds)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/initialize/:projectId', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.initializeDefaultTemplates(Number(req.params.projectId), req.user!.projectIds)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/migrate/:projectId', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.migrateFromChargesConfig(Number(req.params.projectId), req.user!.projectIds)
    res.json({ success: true })
  } catch (e) { next(e) }
})

export default router
