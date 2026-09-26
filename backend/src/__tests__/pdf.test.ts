/** CHG3-007: server PDF renderers + DTO authorization unit tests. */
import { PDFDocument } from 'pdf-lib'

jest.mock('../db/prisma', () => ({
  prisma: {
    maintenanceLetter: { findUnique: jest.fn() },
    payment: { findUnique: jest.fn() },
  },
}))

import { prisma } from '../db/prisma'
import {
  buildLetterPdfData,
  buildReceiptPdfData,
  renderMaintenanceLetterPdf,
  renderReceiptPdf,
  type LetterPdfData,
  type ReceiptPdfData,
} from '../services/pdfService'

const letterFind = prisma.maintenanceLetter.findUnique as unknown as jest.Mock
const paymentFind = prisma.payment.findUnique as unknown as jest.Mock

const LETTER_ROW = {
  id: 11,
  projectId: 1012,
  unitId: 53801,
  financialYear: '2026-27',
  baseAmount: '5000',
  arrears: '500',
  snapshotRatePerSqft: '5',
  snapshotGstPercent: '0',
  snapshotPenaltyPercentage: '0',
  snapshotDiscountPercentage: '5',
  discountAmount: '250',
  finalAmount: '6250',
  isPaid: false,
  isSent: false,
  dueDate: new Date('2026-07-31'),
  generatedDate: new Date('2026-04-02T10:00:00'),
  status: 'Generated',
  snapshotAccountName: 'Society Ac',
  snapshotBankName: 'Bank',
  snapshotAccountNo: '123',
  snapshotIfscCode: 'IFSC0001',
  snapshotBranch: 'Main',
  snapshotBranchAddress: 'Street',
  snapshotQrCodePath: null,
  snapshotUsesSectorConfig: false,
  unit: { unitNumber: 'A-101', ownerName: 'Owner', sectorCode: 'S1', unitType: 'Bungalow', areaSqft: '1000' },
  project: { name: 'Beverly', address: 'Addr', city: 'City', state: 'ST', registrationNo: 'R1' },
  addOns: [{ addonName: 'Water', addonAmount: '1000', remarks: null }],
}

const LETTER_DTO = {
  id: 11, projectId: 1012, unitId: 53801, financialYear: '2026-27',
  baseAmount: 5000, arrears: 500, discountAmount: 250, finalAmount: 6250,
  dueDate: new Date('2026-07-31'), generatedDate: new Date('2026-04-02T10:00:00'), status: 'Generated',
  snapshotDiscountPercentage: 5, snapshotAccountName: 'Society Ac', snapshotBankName: 'Bank',
  snapshotAccountNo: '123', snapshotIfscCode: 'IFSC0001', snapshotBranch: 'Main',
  snapshotBranchAddress: 'Street', snapshotUsesSectorConfig: false, snapshotRatePerSqft: 5,
  unitNumber: 'A-101', ownerName: 'Owner', sectorCode: 'S1', unitType: 'Bungalow', areaSqft: 1000,
  projectName: 'Beverly', projectAddress: 'Addr', projectCity: 'City', projectState: 'ST',
  registrationNo: 'R1',
  addOns: [{ addonName: 'Water', addonAmount: 1000, remarks: null }],
} as LetterPdfData

const RECEIPT_DTO = {
  paymentId: 1, receiptNumber: 'REC-0001', paymentDate: '2026-09-02',
  financialYear: '2026-27', ownerName: 'Owner', unitNumber: 'A-101',
  paymentMode: 'Transfer', remarks: null, paymentAmount: 23650,
  projectName: 'Beverly', projectCity: 'City', projectState: 'ST',
} as ReceiptPdfData

describe('CHG3-007 PDF renderers', () => {
  it('renders a parseable maintenance letter PDF', async () => {
    const bytes = await renderMaintenanceLetterPdf(LETTER_DTO)
    expect(bytes.length).toBeGreaterThan(2000)
    expect(Buffer.from(bytes).slice(0, 5).toString()).toBe('%PDF-')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
  })

  it('renders a parseable receipt PDF', async () => {
    const bytes = await renderReceiptPdf(RECEIPT_DTO)
    expect(bytes.length).toBeGreaterThan(1500)
    expect(Buffer.from(bytes).slice(0, 5).toString()).toBe('%PDF-')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
  })
})

describe('CHG3-007 PDF DTO authorization', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('letter: 404 when missing', async () => {
    letterFind.mockResolvedValue(null)
    await expect(buildLetterPdfData(999, null)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('letter: 403 on cross-project access', async () => {
    letterFind.mockResolvedValue({ ...LETTER_ROW, projectId: 9999 })
    await expect(buildLetterPdfData(11, [1012])).rejects.toMatchObject({ statusCode: 403 })
  })

  it('letter: 422 when bank details missing (Electron parity rule)', async () => {
    letterFind.mockResolvedValue({ ...LETTER_ROW, snapshotAccountNo: null })
    await expect(buildLetterPdfData(11, [1012])).rejects.toMatchObject({ statusCode: 422 })
  })

  it('letter: builds DTO from authoritative record', async () => {
    letterFind.mockResolvedValue(LETTER_ROW)
    const d = await buildLetterPdfData(11, [1012])
    expect(d.finalAmount).toBe(6250)
    expect(d.unitNumber).toBe('A-101')
    expect(d.addOns).toHaveLength(1)
  })

  it('receipt: 404 when missing, 403 on cross-project', async () => {
    paymentFind.mockResolvedValue(null)
    await expect(buildReceiptPdfData(999, null)).rejects.toMatchObject({ statusCode: 404 })
    paymentFind.mockResolvedValue({
      id: 1, projectId: 9999, unitId: 1, financialYear: '2026-27', paymentMode: 'Cash',
      remarks: null, paymentAmount: '100', paymentDate: new Date('2026-09-01'),
      unit: { ownerName: 'O', unitNumber: 'U' }, project: { name: 'P', city: null, state: null }, receipt: null,
    })
    await expect(buildReceiptPdfData(1, [1012])).rejects.toMatchObject({ statusCode: 403 })
  })

  it('receipt: provisional number without persisting when row absent', async () => {
    paymentFind.mockResolvedValue({
      id: 7, projectId: 1012, unitId: 1, financialYear: '2026-27', paymentMode: 'Cash',
      remarks: null, paymentAmount: '100', paymentDate: new Date('2026-09-01'),
      unit: { ownerName: 'O', unitNumber: 'U' }, project: { name: 'P', city: null, state: null }, receipt: null,
    })
    const d = await buildReceiptPdfData(7, [1012])
    expect(d.receiptNumber).toBe('REC-7')
  })
})
