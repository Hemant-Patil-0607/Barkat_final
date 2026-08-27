import { Router } from 'express'
import { z } from 'zod'
import { validateBody } from '../middleware/validate'
import { authenticate } from '../middleware/auth'
import * as authService from '../services/authService'
import * as passwordResetService from '../services/passwordResetService'

const router = Router()

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const result = await authService.login(req.body.email, req.body.password)
    res.json(result)
  } catch (e) { next(e) }
})

router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body
    if (!refreshToken) return res.status(400).json({ error: 'refreshToken required', code: 'VALIDATION_ERROR' })
    const result = await authService.refresh(refreshToken)
    res.json(result)
  } catch (e) { next(e) }
})

router.post('/logout', authenticate, async (req, res, next) => {
  try {
    await authService.logout(req.user!.id, req.body?.refreshToken)
    res.json({ success: true })
  } catch (e) { next(e) }
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
})

router.post('/change-password', authenticate, validateBody(changePasswordSchema), async (req, res, next) => {
  try {
    await authService.changePassword(req.user!.id, req.body.currentPassword, req.body.newPassword)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.post('/forgot-password', async (req, res, next) => {
  try {
    const { email } = req.body
    if (!email) return res.status(400).json({ error: 'email required', code: 'VALIDATION_ERROR' })
    const result = await passwordResetService.requestPasswordReset(email)
    res.json(result)
  } catch (e) { next(e) }
})

router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, newPassword } = req.body
    if (!token || !newPassword) return res.status(400).json({ error: 'token and newPassword required', code: 'VALIDATION_ERROR' })
    await passwordResetService.resetPassword(token, newPassword)
    res.json({ success: true })
  } catch (e) { next(e) }
})

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user })
})

export default router
