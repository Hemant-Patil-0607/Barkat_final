import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as reportService from '../services/reportService'

const router = Router()
router.use(authenticate)

router.get('/financial', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    const filters: Record<string, unknown> = {}
    if (req.query.searchText) filters.searchText = req.query.searchText
    if (req.query.unitType) filters.unitType = req.query.unitType
    if (req.query.status) filters.status = req.query.status
    if (req.query.outstandingMin) filters.outstandingMin = Number(req.query.outstandingMin)
    if (req.query.outstandingMax) filters.outstandingMax = Number(req.query.outstandingMax)
    res.json(await reportService.getFinancialReport(req.user!.projectIds, projectId, filters))
  } catch (e) { next(e) }
})

router.get('/financial-years', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    res.json(await reportService.getAvailableFinancialYears(req.user!.projectIds, projectId))
  } catch (e) { next(e) }
})

export default router
