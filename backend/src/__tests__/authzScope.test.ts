/**
 * PRODUCTION READINESS AUDIT (PRA) — authorization scoping regressions.
 *
 * Covers the five scoping fixes (PRA-1 … PRA-5) found by the pre-integration
 * audit: every business record operation must stay inside the caller's
 * projectIds. super_admin (projectIds === null) keeps full reach.
 */
jest.mock('../db/prisma', () => ({
  prisma: {
    maintenanceRate: { findUnique: jest.fn() },
    maintenanceSlab: { findMany: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
    projectAddonTemplate: { findMany: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn(), createMany: jest.fn() },
    $transaction: jest.fn(),
    maintenanceLetter: { findUnique: jest.fn() },
    payment: { findUnique: jest.fn() },
  },
}))

import { prisma } from '../db/prisma'
import * as rateService from '../services/rateService'
import * as addonTemplateService from '../services/addonTemplateService'
import * as whatsappService from '../services/whatsappService'
import { buildAddOnScopeWhere } from '../services/letterService'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = prisma as unknown as Record<string, any>
const OWN = [1011]
const expectForbidden = (p: Promise<unknown>) =>
  expect(p).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' })

beforeEach(() => {
  jest.clearAllMocks()
})

describe('PRA-1 — rate slab endpoints enforce project scope', () => {
  it('listSlabs rejects a foreign-project rate', async () => {
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 999 })
    await expectForbidden(rateService.listSlabs(5, OWN))
    expect(P.maintenanceSlab.findMany).not.toHaveBeenCalled()
  })

  it('addSlab rejects a foreign-project rate before create', async () => {
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 999 })
    await expectForbidden(rateService.addSlab(5, { due_date: '2026-07-01', discount_percentage: 5 }, OWN))
    expect(P.maintenanceSlab.create).not.toHaveBeenCalled()
  })

  it('listSlabs allows the caller-own project', async () => {
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 1011 })
    P.maintenanceSlab.findMany.mockResolvedValue([])
    await expect(rateService.listSlabs(5, OWN)).resolves.toEqual([])
  })

  it('updateSlab resolves slab → rate and rejects a foreign project', async () => {
    P.maintenanceSlab.findUnique.mockResolvedValue({ id: 7, rateId: 5 })
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 999 })
    await expectForbidden(rateService.updateSlab(7, { discount_percentage: 2 }, OWN))
    expect(P.maintenanceSlab.update).not.toHaveBeenCalled()
  })

  it('deleteSlab rejects a foreign project before delete', async () => {
    P.maintenanceSlab.findUnique.mockResolvedValue({ id: 7, rateId: 5 })
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 999 })
    await expectForbidden(rateService.deleteSlab(7, OWN))
    expect(P.maintenanceSlab.delete).not.toHaveBeenCalled()
  })

  it('updateSlab returns 404 when the slab does not exist', async () => {
    P.maintenanceSlab.findUnique.mockResolvedValue(null)
    await expect(rateService.updateSlab(999999, {}, OWN)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('admin (projectIds null) is not restricted', async () => {
    P.maintenanceRate.findUnique.mockResolvedValue({ id: 5, projectId: 999 })
    P.maintenanceSlab.findMany.mockResolvedValue(['ok'])
    await expect(rateService.listSlabs(5, null)).resolves.toEqual(['ok'])
  })
})

describe('PRA-2 — addon template endpoints enforce project scope', () => {
  it('getProjectTemplates rejects a foreign project before querying', async () => {
    await expectForbidden(addonTemplateService.getProjectTemplates(999, OWN))
    expect(P.projectAddonTemplate.findMany).not.toHaveBeenCalled()
  })

  it('createTemplate rejects a foreign project_id before create', async () => {
    await expectForbidden(addonTemplateService.createTemplate({ project_id: 999, addon_name: 'X', addon_type: 'fixed', amount: 10 }, OWN))
    expect(P.projectAddonTemplate.create).not.toHaveBeenCalled()
  })

  it('updateTemplate resolves the template project and rejects foreign scope', async () => {
    P.projectAddonTemplate.findUnique.mockResolvedValue({ id: 3, projectId: 999 })
    await expectForbidden(addonTemplateService.updateTemplate(3, { amount: 5 }, OWN))
    expect(P.projectAddonTemplate.update).not.toHaveBeenCalled()
  })

  it('deleteTemplate returns 404 when the template does not exist', async () => {
    P.projectAddonTemplate.findUnique.mockResolvedValue(null)
    await expect(addonTemplateService.deleteTemplate(999999, OWN)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('reorderTemplates rejects when any template belongs to a foreign project', async () => {
    P.projectAddonTemplate.findMany.mockResolvedValue([{ id: 1, projectId: 1011 }, { id: 2, projectId: 999 }])
    await expectForbidden(addonTemplateService.reorderTemplates([{ id: 1, sort_order: 1 }, { id: 2, sort_order: 2 }], OWN))
    expect(P.$transaction).not.toHaveBeenCalled()
  })

  it('reorderTemplates rejects when a requested template is missing', async () => {
    P.projectAddonTemplate.findMany.mockResolvedValue([{ id: 1, projectId: 1011 }])
    await expect(addonTemplateService.reorderTemplates([{ id: 1, sort_order: 1 }, { id: 404, sort_order: 2 }], OWN)).rejects.toMatchObject({ statusCode: 404 })
    expect(P.$transaction).not.toHaveBeenCalled()
  })

  it('initializeDefaultTemplates allows the caller-own project', async () => {
    P.projectAddonTemplate.findMany.mockResolvedValue([])
    P.projectAddonTemplate.createMany.mockResolvedValue({ count: 3 })
    await expect(addonTemplateService.initializeDefaultTemplates(1011, OWN)).resolves.toBe(true)
    expect(P.projectAddonTemplate.createMany).toHaveBeenCalled()
  })
})

describe('PRA-4 — WhatsApp send targets enforce project scope', () => {
  it('assertLetterScope rejects a foreign letter before send', async () => {
    P.maintenanceLetter.findUnique.mockResolvedValue({ projectId: 999 })
    await expectForbidden(whatsappService.assertLetterScope(1, OWN))
  })

  it('assertLetterScope passes for an own letter', async () => {
    P.maintenanceLetter.findUnique.mockResolvedValue({ projectId: 1011 })
    await expect(whatsappService.assertLetterScope(1, OWN)).resolves.toEqual({ projectId: 1011 })
  })

  it('assertPaymentScopeForUser rejects a foreign payment before send', async () => {
    P.payment.findUnique.mockResolvedValue({ projectId: 999 })
    await expectForbidden(whatsappService.assertPaymentScopeForUser(1, OWN))
  })

  it('assertPaymentScopeForUser passes for an own payment', async () => {
    P.payment.findUnique.mockResolvedValue({ projectId: 1011 })
    await expect(whatsappService.assertPaymentScopeForUser(1, OWN)).resolves.toEqual({ projectId: 1011 })
  })

  it('assertProjectScope rejects foreign explicit project ids', () => {
    expect(() => whatsappService.assertProjectScope(999, OWN)).toThrowError(
      expect.objectContaining({ statusCode: 403 })
    )
  })
})

describe('PRA-5 — add-on listing scope', () => {
  it('buildAddOnsScopeWhere restricts listed add-ons to the caller projects', () => {
    expect(buildAddOnScopeWhere(OWN)).toEqual({ letter: { projectId: { in: [1011] } } })
  })

  it('buildAddOnsScopeWhere is unrestricted for admins', () => {
    expect(buildAddOnScopeWhere(null)).toEqual({})
  })
})
