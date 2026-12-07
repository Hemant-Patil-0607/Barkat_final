import { Router } from 'express'
import { authenticate } from '../middleware/auth'
import { requirePermission } from '../middleware/rbac'
import { prisma } from '../db/prisma'

const router = Router()
router.use(authenticate)

router.get('/', requirePermission('settings:read'), async (_req, res, next) => {
  try { res.json(await prisma.setting.findMany()) } catch (e) { next(e) }
})

router.put('/:key', requirePermission('settings:write'), async (req, res, next) => {
  try {
    const setting = await prisma.setting.upsert({
      where: { key: String(req.params.key) },
      update: { value: String(req.body.value ?? '') },
      create: { key: String(req.params.key), value: String(req.body.value ?? '') },
    })
    res.json(setting)
  } catch (e) { next(e) }
})

router.delete('/:key', requirePermission('settings:write'), async (req, res, next) => {
  try { await prisma.setting.delete({ where: { key: String(req.params.key) } }); res.json({ success: true }) } catch (e) { next(e) }
})

export default router
