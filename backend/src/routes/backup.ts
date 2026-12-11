import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission, requirePlatformAdmin } from '../middleware/rbac'
import { uploadSingle } from '../middleware/upload'
import * as backupService from '../services/backupService'

const router = Router()
router.use(authenticate)

router.post(
  '/',
  requirePermission('backup:write'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      const result = await backupService.createCloudBackup(req.user!.id)
      res.status(201).json(result)
    } catch (e) {
      next(e)
    }
  }
)

router.get(
  '/',
  requirePermission('backup:read'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 20
      res.json(await backupService.listBackups(limit))
    } catch (e) {
      next(e)
    }
  }
)

router.post(
  '/:id/verify',
  requirePermission('backup:read'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      res.json(await backupService.verifyBackup(String(req.params.id)))
    } catch (e) {
      next(e)
    }
  }
)

// Download a backup artifact (CHG3-011) — streamed bytes, safe filename.
router.get(
  '/:id/download',
  requirePermission('backup:read'),
  requirePlatformAdmin(),
  async (req, res, next) => {
    try {
      const { buffer, filename, contentType } = await backupService.downloadBackup(
        String(req.params.id)
      )
      res.setHeader('Content-Type', contentType)
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      res.send(buffer)
    } catch (e) {
      next(e)
    }
  }
)

// Restore preview (CHG3-011) — validates an uploaded artifact or a stored
// backup id. No writes. Use ?backupId= for stored backups, else multipart file.
router.post(
  '/restore/preview',
  requirePermission('backup:write'),
  requirePlatformAdmin(),
  uploadSingle,
  async (req, res, next) => {
    try {
      if (req.query.backupId) {
        const { buffer, filename } = await backupService.downloadBackup(String(req.query.backupId))
        res.json(await backupService.previewRestore(buffer, filename))
        return
      }
      if (!req.file)
        return res.status(400).json({
          error: 'Backup file is required (field: file) or ?backupId=',
          code: 'VALIDATION_ERROR'
        })
      res.json(await backupService.previewRestore(req.file.buffer, req.file.originalname))
    } catch (e) {
      next(e)
    }
  }
)

// Restore commit (CHG3-011) — requires explicit { confirm: true }.
// Safety backup first, single transaction, counts verified, audit logged.
router.post(
  '/restore',
  requirePermission('backup:write'),
  requirePlatformAdmin(),
  uploadSingle,
  async (req, res, next) => {
    try {
      const confirm = req.body?.confirm === true || req.body?.confirm === 'true'
      if (req.query.backupId || req.body?.backupId) {
        const id = String(req.query.backupId ?? req.body.backupId)
        const { buffer, filename } = await backupService.downloadBackup(id)
        res.json(await backupService.restoreFromBackup(buffer, filename, req.user!.id, confirm))
        return
      }
      if (!req.file)
        return res.status(400).json({
          error: 'Backup file is required (field: file) or backupId',
          code: 'VALIDATION_ERROR'
        })
      res.json(
        await backupService.restoreFromBackup(
          req.file.buffer,
          req.file.originalname,
          req.user!.id,
          confirm
        )
      )
    } catch (e) {
      next(e)
    }
  }
)

export default router
