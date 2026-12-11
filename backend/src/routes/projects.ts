import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { uploadSingle } from '../middleware/upload'
import * as projectService from '../services/projectService'
import * as workbookImportService from '../services/workbookImportService'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('projects:read'), async (req, res, next) => {
  try { res.json(await projectService.listProjects(req.user!.projectIds)) } catch (e) { next(e) }
})

// Dashboard stats (static path — must be declared BEFORE '/:id' or the
// single-segment matcher captures 'stats' / 'setup-summaries' as an id).
router.get('/stats/dashboard', requirePermission('dashboard:read'), async (req, res, next) => {
  try {
    const filters: { financialYear?: string; unitType?: string; status?: string } = {}
    if (req.query.financialYear) filters.financialYear = String(req.query.financialYear)
    if (req.query.unitType) filters.unitType = String(req.query.unitType)
    if (req.query.status) filters.status = String(req.query.status)
    res.json(await projectService.getDashboardStats(req.user!.projectIds, filters))
  } catch (e) { next(e) }
})

// Setup summaries (static path — declared before '/:id' for the same reason).
router.get('/setup-summaries', requirePermission('projects:read'), async (req, res, next) => {
  try {
    const fy = req.query.financialYear ? String(req.query.financialYear) : undefined
    res.json(await projectService.getSetupSummaries(req.user!.projectIds, fy))
  } catch (e) { next(e) }
})

router.get('/:id', requirePermission('projects:read'), async (req, res, next) => {
  try { res.json(await projectService.getProjectById(Number(req.params.id), req.user!.projectIds)) } catch (e) { next(e) }
})

router.post('/', requirePermission('projects:write'), async (req, res, next) => {
  try { res.status(201).json(await projectService.createProject(req.body, req.user?.id)) } catch (e) { next(e) }
})

router.patch('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (req.user!.projectIds && !req.user!.projectIds.includes(id)) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    res.json(await projectService.updateProject(id, req.body))
  } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('projects:delete'), async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (req.user!.projectIds && !req.user!.projectIds.includes(id)) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    await projectService.deleteProject(id)
    res.json({ success: true })
  } catch (e) { next(e) }
})

// Sector configs
router.get('/:id/sector-configs', requirePermission('projects:read'), async (req, res, next) => {
  try {
    // PRA-3 (readiness audit): scope check — these configs include bank details.
    const id = Number(req.params.id)
    if (req.user!.projectIds && !req.user!.projectIds.includes(id)) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    res.json(await projectService.getSectorConfigs(id))
  } catch (e) { next(e) }
})

router.put('/:id/sector-configs', requirePermission('projects:write'), async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (req.user!.projectIds && !req.user!.projectIds.includes(id)) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    await projectService.saveSectorConfigs(id, req.body.configs ?? req.body)
    res.json({ success: true })
  } catch (e) { next(e) }
})

// Charges config
router.get('/:id/charges-config', requirePermission('projects:read'), async (req, res, next) => {
  try {
    // PRA-3 (readiness audit): scope check — same as sector-configs.
    const id = Number(req.params.id)
    if (req.user!.projectIds && !req.user!.projectIds.includes(id)) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    res.json(await projectService.getChargesConfig(id))
  } catch (e) { next(e) }
})

router.put('/:id/charges-config', requirePermission('projects:write'), async (req, res, next) => {
  try {
    if (req.user!.projectIds && !req.user!.projectIds.includes(Number(req.params.id))) return res.status(403).json({ error: 'Access denied', code: 'FORBIDDEN' })
    res.json(await projectService.saveChargesConfig({ ...req.body, projectId: Number(req.params.id) }))
  } catch (e) { next(e) }
})

// Standard-workbook import preview (CHG3-009) — parses the uploaded file and
// returns projects/rows/rates/payments with warnings + blockers. No writes.
router.post('/import-workbook/preview', requirePermission('projects:write'), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required (field: file)', code: 'VALIDATION_ERROR' })
    res.json(await workbookImportService.previewWorkbookFile(req.file.buffer, req.file.originalname))
  } catch (e) { next(e) }
})

// Standard-workbook import commit (CHG3-009) — validates the full payload,
// then commits project + sectors + ledger + rates + payments atomically.
// Any failure rolls back everything: no partial writes.
router.post(
  '/import-workbook',
  requirePermission('projects:write'),
  requirePermission('units:write'),
  requirePermission('letters:write'),
  requirePermission('payments:write'),
  async (req, res, next) => {
    try {
      res.json(await workbookImportService.commitWorkbookProject(req.body, req.user!.projectIds))
    } catch (e) { next(e) }
  },
)

router.get('/:id/setup-summary', requirePermission('projects:read'), async (req, res, next) => {
  try {
    const fy = req.query.financialYear ? String(req.query.financialYear) : undefined
    res.json(await projectService.getSetupSummary(Number(req.params.id), fy, req.user!.projectIds))
  } catch (e) { next(e) }
})

export default router
