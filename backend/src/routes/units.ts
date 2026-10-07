import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { uploadSingle } from '../middleware/upload'
import * as unitService from '../services/unitService'
import * as importService from '../services/importService'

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

// Units Excel import (CHG3-009) — multipart file, strict validation, single
// transaction on commit. ?dryRun=true returns per-row preview without writing.
router.post('/import', requirePermission('units:write'), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required (field: file)', code: 'VALIDATION_ERROR' })
    const projectId = Number(req.body.projectId)
    const dryRun = req.query.dryRun === 'true' || req.body.dryRun === 'true'
    res.json(await importService.importUnitsFile(req.file.buffer, req.file.originalname, projectId, dryRun, req.user!.projectIds))
  } catch (e) { next(e) }
})

// Ledger Excel import (CHG3-009) — units upsert + year letters + add-ons,
// same transactional semantics as the desktop importLedger flow.
router.post('/import-ledger', requirePermission('units:write'), requirePermission('letters:write'), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required (field: file)', code: 'VALIDATION_ERROR' })
    const projectId = Number(req.body.projectId)
    const dryRun = req.query.dryRun === 'true' || req.body.dryRun === 'true'
    res.json(await importService.importLedgerFile(req.file.buffer, req.file.originalname, projectId, dryRun, req.user!.projectIds))
  } catch (e) { next(e) }
})

export default router
