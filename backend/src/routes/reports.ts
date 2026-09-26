import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import * as reportService from '../services/reportService'
import * as excelService from '../services/excelService'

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

// Financial report Excel export (CHG3-008) — server-rendered XLSX from
// authoritative records. Read-only; same workbook as the desktop exporter.
router.get('/financial-export', requirePermission('reports:export'), async (req, res, next) => {
  try {
    const projectId = req.query.projectId ? Number(req.query.projectId) : undefined
    const q = (k: string): string | undefined => {
      const v = req.query[k]
      return typeof v === 'string' && v !== '' ? v : undefined
    }
    const num = (k: string): number | null => {
      const v = q(k)
      if (v === undefined) return null
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    const payload = await excelService.buildFinancialExportData(req.user!.projectIds, projectId, {
      searchText: q('searchText'),
      selectedUnitType: q('selectedUnitType') ?? q('unitType') ?? null,
      selectedStatus: q('selectedStatus') ?? q('status') ?? null,
      outstandingMin: num('outstandingMin'),
      outstandingMax: num('outstandingMax'),
    })
    const buffer = await excelService.renderFinancialReportExcel(payload)
    const filename = excelService.financialExportFilename(payload.selectedProjectName, payload.hasActiveFilters)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(buffer)
  } catch (e) { next(e) }
})

export default router
