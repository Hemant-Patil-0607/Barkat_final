import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as addonTemplateService from '../services/addonTemplateService'

const router = Router()
router.use(authenticate)

router.get('/project/:projectId', requirePermission('projects:read'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.getProjectTemplates(Number(req.params.projectId)))
  } catch (e) { next(e) }
})

router.get('/project/:projectId/enabled', requirePermission('projects:read'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.getEnabledTemplates(Number(req.params.projectId)))
  } catch (e) { next(e) }
})

router.post('/', requirePermission('projects:write'), async (req, res, next) => {
  try {
    res.status(201).json(await addonTemplateService.createTemplate(req.body))
  } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    res.json(await addonTemplateService.updateTemplate(Number(req.params.id), req.body))
  } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.deleteTemplate(Number(req.params.id))
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/reorder', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.reorderTemplates(req.body.templates ?? req.body)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/initialize/:projectId', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.initializeDefaultTemplates(Number(req.params.projectId))
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/migrate/:projectId', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await addonTemplateService.migrateFromChargesConfig(Number(req.params.projectId))
    res.json({ success: true })
  } catch (e) { next(e) }
})

export default router
