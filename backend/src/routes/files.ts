import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { uploadSingle } from '../middleware/upload'
import * as fileAssetService from '../services/fileAssetService'

const router = Router()
router.use(authenticate)

// Upload a project asset (letterhead / QR / document). Multipart field: file.
router.post('/upload', requirePermission('projects:write'), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required (field: file)', code: 'VALIDATION_ERROR' })
    const projectId = Number(req.body.projectId)
    const assetType = String(req.body.assetType || '')
    const asset = await fileAssetService.uploadAsset(
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype,
      projectId,
      assetType,
      req.user!.id,
      req.user!.projectIds,
    )
    res.status(201).json(asset)
  } catch (e) { next(e) }
})

// Replace an asset's bytes (same row, new object; old object cleaned up).
router.put('/:id', requirePermission('projects:write'), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required (field: file)', code: 'VALIDATION_ERROR' })
    const asset = await fileAssetService.replaceAsset(
      Number(req.params.id),
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype,
      req.user!.id,
      req.user!.projectIds,
    )
    res.json(asset)
  } catch (e) { next(e) }
})

// List a project's assets.
router.get('/', requirePermission('projects:read'), async (req, res, next) => {
  try {
    const projectId = Number(req.query.projectId)
    res.json(await fileAssetService.listAssets(projectId, req.user!.projectIds))
  } catch (e) { next(e) }
})

// Short-lived signed download URL. Server resolves id → stored key.
router.get('/:id/url', requirePermission('projects:read'), async (req, res, next) => {
  try {
    res.json(await fileAssetService.getAssetDownloadUrl(Number(req.params.id), req.user!.projectIds))
  } catch (e) { next(e) }
})

router.delete('/:id', requirePermission('projects:write'), async (req, res, next) => {
  try {
    await fileAssetService.deleteAsset(Number(req.params.id), req.user!.projectIds)
    res.json({ success: true })
  } catch (e) { next(e) }
})

export default router
