/**
 * Server-side PDF generation (CHG3-007) — pdf-lib, same library as the
 * Electron reference implementation (BasePDFGenerator / PaymentService /
 * MaintenanceLetterService). Layout, section order, labels, and formatting
 * rules mirror the desktop renderers; all values come from authoritative
 * backend records. Renderers are strictly read-only (no business writes).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'

// ---------------------------------------------------------------------------
// Layout constants (mirror BasePDFGenerator + CONFIG.PDF)
// ---------------------------------------------------------------------------

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 40
const CONTENT_W = PAGE_W - MARGIN * 2

const C = {
  PRIMARY: rgb(0.12, 0.32, 0.58),
  SECONDARY: rgb(0.85, 0.65, 0.13),
  ACCENT: rgb(0.17, 0.48, 0.37),
  TEXT: rgb(0.15, 0.15, 0.15),
  GRAY: rgb(0.45, 0.45, 0.45),
  LIGHT_GRAY: rgb(0.96, 0.96, 0.96),
  SUCCESS: rgb(0.17, 0.48, 0.37),
  BORDER: rgb(0.82, 0.82, 0.82),
}

interface Fonts {
  regular: PDFFont
  bold: PDFFont
  italic: PDFFont
}

interface Ctx {
  doc: PDFDocument
  page: PDFPage
  fonts: Fonts
  y: number
}

async function newCtx(): Promise<Ctx> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([PAGE_W, PAGE_H])
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  }
  return { doc, page, fonts, y: PAGE_H - MARGIN }
}

function wrap(font: PDFFont, text: string, maxWidth: number, size: number): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w
    if (font.widthOfTextAtSize(cand, size) <= maxWidth || !cur) cur = cand
    else { lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  return lines
}

function inr(n: number): string {
  return `Rs. ${Number(n || 0).toLocaleString('en-IN')}`
}

function fmtDateEN(d: Date | string | null | undefined): string {
  if (!d) return '—'
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) return '—'
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fmtDateIN(d: Date | string | null | undefined): string {
  if (!d) return '—'
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) return typeof d === 'string' ? d : '—'
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fmtLongDateIN(d: Date | string | null | undefined): string | undefined {
  if (!d) return undefined
  const dt = d instanceof Date ? d : new Date(d)
  if (Number.isNaN(dt.getTime())) return undefined
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}

function centeredDivider(ctx: Ctx, text: string, size: number, advanceAfter: number): void {
  const w = ctx.fonts.bold.widthOfTextAtSize(text, size)
  const cx = (PAGE_W - w) / 2
  ctx.page.drawText(text, { x: cx, y: ctx.y, size, font: ctx.fonts.bold, color: C.TEXT })
  const gap = 10
  if (cx - gap > MARGIN) {
    ctx.page.drawLine({ start: { x: MARGIN, y: ctx.y + 4 }, end: { x: cx - gap, y: ctx.y + 4 }, thickness: 0.8, color: C.BORDER })
  }
  if (cx + w + gap < PAGE_W - MARGIN) {
    ctx.page.drawLine({ start: { x: cx + w + gap, y: ctx.y + 4 }, end: { x: PAGE_W - MARGIN, y: ctx.y + 4 }, thickness: 0.8, color: C.BORDER })
  }
  ctx.y -= advanceAfter
}

function formatUnitReference(plotNumber: string, sector?: string | null, unitType?: string | null): string {
  const num = String(plotNumber || '').trim() || '01'
  const sec = String(sector || '').trim()
  const type = String(unitType || 'Plot').trim() || 'Plot'
  const prefix = type === 'BMF' ? 'BMF-' : type === 'Bungalow' ? 'B-' : `${type.substring(0, 1)}-`
  const bare = num.replace(new RegExp(`^${prefix.replace('-', '\\-')}`, 'i'), '') || '01'
  return `${sec ? `${sec}/` : ''}${prefix}${bare}`
}

// ---------------------------------------------------------------------------
// Maintenance letter
// ---------------------------------------------------------------------------

export interface LetterPdfData {
  id: number
  projectId: number
  unitId: number
  financialYear: string
  baseAmount: number
  arrears: number
  discountAmount: number
  finalAmount: number
  dueDate: Date | null
  generatedDate: Date
  status: string
  snapshotDiscountPercentage: number
  snapshotAccountName: string | null
  snapshotBankName: string | null
  snapshotAccountNo: string | null
  snapshotIfscCode: string | null
  snapshotBranch: string | null
  snapshotBranchAddress: string | null
  snapshotUsesSectorConfig: boolean
  snapshotRatePerSqft: number
  unitNumber: string
  ownerName: string
  sectorCode: string | null
  unitType: string
  areaSqft: number
  projectName: string
  projectAddress: string | null
  projectCity: string | null
  projectState: string | null
  registrationNo: string | null
  addOns: { addonName: string; addonAmount: number; remarks: string | null }[]
}

function num(v: unknown): number {
  if (v === null || v === undefined) return 0
  const n = Number(String(v))
  return Number.isFinite(n) ? n : 0
}

/** CHG3-010: embed the project's latest letterhead asset (contain-fit) when one
 * exists. Returns false on any failure so callers keep the text fallback. */
async function tryDrawLetterheadImage(
  ctx: Ctx,
  projectId: number,
  frameX: number,
  frameY: number,
  frameW: number,
  frameH: number,
): Promise<boolean> {
  try {
    const { getLatestAssetBuffer } = await import('./fileAssetService')
    const asset = await getLatestAssetBuffer(projectId, 'letterhead')
    if (!asset || !asset.bytes || asset.bytes.length === 0) return false
    let img
    try {
      img = await ctx.doc.embedPng(asset.bytes)
    } catch {
      img = await ctx.doc.embedJpg(asset.bytes)
    }
    if (!img.width || !img.height) return false
    const scale = Math.min(frameW / img.width, frameH / img.height)
    const dw = img.width * scale
    const dh = img.height * scale
    ctx.page.drawImage(img, {
      x: frameX + (frameW - dw) / 2,
      y: frameY + (frameH - dh) / 2,
      width: dw,
      height: dh,
    })
    return true
  } catch {
    return false
  }
}

/** Read-only DTO assembly. Enforces project isolation + Electron preconditions. */
export async function buildLetterPdfData(letterId: number, projectIds?: number[] | null): Promise<LetterPdfData> {
  const letter = await prisma.maintenanceLetter.findUnique({
    where: { id: letterId },
    include: { unit: true, project: true, addOns: { orderBy: { id: 'asc' } } },
  })
  if (!letter) throw new AppError(404, 'Maintenance letter not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(letter.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  const area = num(letter.unit.areaSqft)
  if (!area || area <= 0) {
    throw new AppError(422, `Invalid plot area (${letter.unit.areaSqft || 0}) for unit. Please check unit configuration.`, 'VALIDATION_ERROR')
  }
  const missing: string[] = []
  if (!letter.snapshotAccountName?.trim()) missing.push('Account Name')
  if (!letter.snapshotAccountNo?.trim()) missing.push('Account Number')
  if (!letter.snapshotBankName?.trim()) missing.push('Bank Name')
  if (!letter.snapshotIfscCode?.trim()) missing.push('IFSC Code')
  if (missing.length > 0) {
    throw new AppError(422, `Cannot generate PDF: Missing required bank details: ${missing.join(', ')}. Please configure the matching sector bank details in Project Settings first.`, 'VALIDATION_ERROR')
  }

  return {
    id: letter.id,
    projectId: letter.projectId,
    unitId: letter.unitId,
    financialYear: letter.financialYear,
    baseAmount: num(letter.baseAmount),
    arrears: num(letter.arrears),
    discountAmount: num(letter.discountAmount),
    finalAmount: num(letter.finalAmount),
    dueDate: letter.dueDate,
    generatedDate: letter.generatedDate,
    status: letter.status,
    snapshotDiscountPercentage: num(letter.snapshotDiscountPercentage),
    snapshotAccountName: letter.snapshotAccountName,
    snapshotBankName: letter.snapshotBankName,
    snapshotAccountNo: letter.snapshotAccountNo,
    snapshotIfscCode: letter.snapshotIfscCode,
    snapshotBranch: letter.snapshotBranch,
    snapshotBranchAddress: letter.snapshotBranchAddress,
    snapshotUsesSectorConfig: letter.snapshotUsesSectorConfig,
    snapshotRatePerSqft: num(letter.snapshotRatePerSqft),
    unitNumber: letter.unit.unitNumber,
    ownerName: letter.unit.ownerName,
    sectorCode: letter.unit.sectorCode,
    unitType: letter.unit.unitType,
    areaSqft: area,
    projectName: letter.project.name,
    projectAddress: letter.project.address,
    projectCity: letter.project.city,
    projectState: letter.project.state,
    registrationNo: (letter.project as unknown as { registrationNo?: string | null }).registrationNo ?? null,
    addOns: letter.addOns.map((a) => ({ addonName: a.addonName, addonAmount: num(a.addonAmount), remarks: a.remarks })),
  }
}

export async function renderMaintenanceLetterPdf(d: LetterPdfData): Promise<Uint8Array> {
  const ctx = await newCtx()
  const { page, fonts } = ctx

  // ── Banner (no letterhead files in cloud: society-name fallback, as Electron does) ──
  const societyName = d.projectName || 'Maintenance Letter'
  const regNo = d.registrationNo || ''
  const bannerH = 118
  const bannerTop = ctx.y + 4
  const bannerBottom = bannerTop - bannerH
  page.drawRectangle({ x: MARGIN, y: bannerBottom, width: CONTENT_W, height: bannerH, color: rgb(0.98, 0.98, 0.97) })
  // CHG3-010: project letterhead image when uploaded; otherwise the text fallback below.
  const drewLetterhead = await tryDrawLetterheadImage(ctx, d.projectId, MARGIN, bannerBottom + 4, CONTENT_W, bannerH - 2)
  if (!drewLetterhead) {
    wrap(fonts.bold, societyName, CONTENT_W - 32, 24).slice(0, 2).forEach((line, i) => {
      page.drawText(line, { x: MARGIN + 18, y: bannerTop - 34 - i * 24, size: 24, font: fonts.bold, color: C.SECONDARY })
    })
    page.drawText('Sector Maintenance Statement', { x: MARGIN + 18, y: bannerTop - 58, size: 10, font: fonts.bold, color: C.ACCENT })
  }
  const subline = [
    d.sectorCode?.trim() ? `Sector ${d.sectorCode.trim()}` : null,
    regNo ? `Regd. No. ${regNo}` : null,
  ].filter(Boolean) as string[]
  if (subline.length > 0) {
    page.drawText(subline.join('  |  '), { x: MARGIN + 18, y: bannerBottom + 20, size: 8.5, font: fonts.regular, color: C.TEXT })
  }
  ctx.y = bannerBottom - 2
  if (d.projectAddress) {
    const cityState = [d.projectCity, d.projectState].filter(Boolean).join(', ')
    const full = cityState ? `${d.projectAddress}, ${cityState}` : d.projectAddress
    page.drawRectangle({ x: MARGIN, y: ctx.y - 18, width: CONTENT_W, height: 18, color: rgb(0.92, 0.97, 0.97) })
    page.drawText(wrap(fonts.regular, full, CONTENT_W - 24, 8.5)[0] || full, { x: MARGIN + 12, y: ctx.y - 12, size: 8.5, font: fonts.regular, color: C.TEXT })
    ctx.y -= 30
  }
  ctx.y -= 10
  centeredDivider(ctx, 'MAINTENANCE LETTER', 10.3, 18)

  // ── FY title + items header ──
  const [startYear, endShort] = String(d.financialYear || '').split('-')
  if (startYear && endShort) {
    const endYear = endShort.length === 2 ? startYear.slice(0, 2) + endShort : endShort
    centeredDivider(ctx, `FOR APRIL ${startYear} - MARCH ${endYear}`, 10.2, 18)
  } else {
    ctx.y -= 25
  }
  page.drawText('ITEMS & ARREARS', { x: MARGIN, y: ctx.y, size: 10.8, font: fonts.bold, color: C.TEXT })
  ctx.y -= 18

  // ── Customer card ──
  const owners = d.ownerName || 'N/A'
  const badge = formatUnitReference(d.unitNumber, d.sectorCode, d.unitType)
  const genDate = d.generatedDate instanceof Date ? d.generatedDate : new Date(d.generatedDate)
  const issueDate = fmtDateIN(Number.isNaN(genDate.getTime()) ? new Date() : genDate)
  const dueDate = fmtDateIN(d.dueDate || genDate)
  const ownerLines = wrap(fonts.bold, owners, 220, 15).slice(0, 2)
  const metaLines = [`UNIT REF: ${badge}`, `TYPE: ${d.unitType}`, d.sectorCode?.trim() ? `SECTOR: ${d.sectorCode.trim()}` : null].filter(Boolean) as string[]
  const cardH = 110
  const cardBottom = ctx.y - cardH
  page.drawRectangle({ x: MARGIN, y: cardBottom, width: CONTENT_W, height: cardH, color: rgb(0.985, 0.987, 0.988), borderColor: C.BORDER, borderWidth: 0.65 })
  page.drawText('CUSTOMER:', { x: MARGIN + 14, y: cardBottom + cardH - 13.5, size: 7.8, font: fonts.regular, color: C.GRAY })
  ownerLines.forEach((line, i) => {
    page.drawText(line, { x: MARGIN + 14, y: cardBottom + cardH - 40 - i * 17, size: 15, font: fonts.bold, color: C.TEXT })
  })
  metaLines.forEach((line, i) => {
    page.drawText(line, { x: MARGIN + 14, y: cardBottom + 34 - i * 13, size: 8.6, font: fonts.regular, color: C.TEXT })
  })
  const paneW = 166
  const paneX = MARGIN + CONTENT_W - paneW - 16
  page.drawRectangle({ x: paneX, y: cardBottom + 12, width: paneW, height: 76, color: rgb(0.10, 0.56, 0.55), borderColor: rgb(0.07, 0.44, 0.43), borderWidth: 0.55 })
  page.drawText('MAINTENANCE', { x: paneX + 11, y: cardBottom + 70, size: 10.9, font: fonts.bold, color: rgb(1, 1, 1) })
  const sumRows: [string, string][] = [['Issue Date', issueDate], ['Due Date', dueDate], ['Statement FY', d.financialYear]]
  sumRows.forEach(([label, value], i) => {
    const rowY = cardBottom + 54 - i * 13
    page.drawText(`${label}:`, { x: paneX + 19, y: rowY, size: 7.25, font: fonts.regular, color: rgb(0.92, 0.985, 0.98) })
    const vw = fonts.bold.widthOfTextAtSize(value, 7.9)
    page.drawText(value, { x: paneX + paneW - 18 - vw, y: rowY, size: 7.9, font: fonts.bold, color: rgb(1, 1, 1) })
  })
  ctx.y = cardBottom - 20
  page.drawText('Dear Resident,', { x: MARGIN, y: ctx.y, size: 10.5, font: fonts.regular, color: C.TEXT })
  ctx.y -= 16
  const intro = 'Below is the maintenance statement for your unit, including the current maintenance amount, any add-ons, previous arrears, and the payable totals.'
  const introLines = wrap(fonts.regular, intro, CONTENT_W, 8.75)
  introLines.forEach((line, i) => {
    page.drawText(line, { x: MARGIN, y: ctx.y - i * 12.75, size: 8.75, font: fonts.regular, color: C.GRAY })
  })
  ctx.y -= Math.max(26, introLines.length * 12.75 + 8)

  // ── Amount table ──
  const plotArea = d.areaSqft
  const baseAmount = d.baseAmount
  const discountAmount = d.discountAmount
  const arrearsAmount = d.arrears
  const addons = d.addOns.map((a) => ({ ...a, addonAmount: num(a.addonAmount) })).filter((a) => a.addonAmount > 0)
  const rateRaw = d.snapshotRatePerSqft > 0 ? d.snapshotRatePerSqft : (plotArea > 0 ? baseAmount / plotArea : 0)
  const rateShown = Number.isFinite(rateRaw) ? Math.round(rateRaw * 100) / 100 : 0
  const totalBefore = d.finalAmount
  const totalAfter = totalBefore + discountAmount
  const addOnsTotal = addons.reduce((s, a) => s + a.addonAmount, 0)
  const storedPct = d.snapshotDiscountPercentage
  const discountPct = storedPct > 0 ? storedPct : (baseAmount > 0 && discountAmount > 0 ? Math.round((discountAmount / baseAmount) * 10000) / 100 : 0)
  const discountPctLabel = Number.isInteger(discountPct) ? String(discountPct) : discountPct.toFixed(2).replace(/\.00$/, '')
  const [fyStart, fyEndShort] = String(d.financialYear || '').split('-')
  const fullEndYear = !fyEndShort ? undefined : fyEndShort.length === 2 ? `${String(d.financialYear).slice(0, 2)}${fyEndShort}` : fyEndShort
  const deadlineLabel = d.dueDate ? fmtLongDateIN(d.dueDate) : undefined
  const afterStartLabel = fyStart ? `1 August ${fyStart}` : undefined
  const fyEndLabel = fullEndYear ? `31 March ${fullEndYear}` : undefined

  const breakdown: { title: string; details: string; amount: string }[] = [{
    title: 'Current Maintenance',
    details: `${plotArea.toLocaleString('en-IN')} sqft x Rs. ${rateShown.toLocaleString('en-IN', { minimumFractionDigits: rateShown % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`,
    amount: inr(baseAmount),
  }]
  for (const a of addons) {
    breakdown.push({ title: a.addonName, details: a.remarks?.trim() || 'Additional charge included in this statement', amount: inr(a.addonAmount) })
  }
  if (arrearsAmount > 0) {
    breakdown.push({ title: 'Arrears', details: 'Previous outstanding amount carried forward', amount: inr(arrearsAmount) })
  }
  while (breakdown.length < 4) breakdown.push({ title: '', details: '', amount: '' })

  const tableW = CONTENT_W * 0.655
  const totalsGap = 14
  const totalsW = CONTENT_W - tableW - totalsGap
  const totalsX = MARGIN + tableW + totalsGap
  const headerH = 30
  const colW = [tableW * 0.10, tableW * 0.31, tableW * 0.39, tableW * 0.20]
  const colX = [MARGIN, MARGIN + colW[0], MARGIN + colW[0] + colW[1], MARGIN + colW[0] + colW[1] + colW[2]]
  const rowHs = breakdown.map((row, i) => {
    const tl = wrap(fonts.bold, row.title, colW[1] - 16, 8.75).length
    const dl = wrap(fonts.regular, row.details, colW[2] - 16, 8.25).length
    const contentH = Math.max(tl > 0 ? 8.75 + (tl - 1) * 10 : 0, dl > 0 ? 8.25 + (dl - 1) * 9 : 0, row.amount ? 8.75 : 0)
    return Math.max(i < 2 ? 28 : 24, 13 + contentH + 8)
  })
  const tableH = headerH + rowHs.reduce((s, h) => s + h, 0)
  const tableY = ctx.y - tableH
  page.drawRectangle({ x: MARGIN, y: tableY, width: tableW, height: tableH, borderColor: C.BORDER, borderWidth: 0.65 })
  page.drawRectangle({ x: MARGIN, y: tableY + tableH - headerH, width: tableW, height: headerH, color: rgb(0.18, 0.42, 0.31) })
  ;['No.', 'Item Description', 'Details', 'Amount'].forEach((h, i) => {
    const tw = fonts.bold.widthOfTextAtSize(h, 8.5)
    page.drawText(h, { x: colX[i] + (colW[i] - tw) / 2, y: tableY + tableH - 19, size: 8.5, font: fonts.bold, color: rgb(1, 1, 1) })
  })
  let rowY = tableY + tableH - headerH
  breakdown.forEach((row, i) => {
    rowY -= rowHs[i]
    if (i % 2 === 0) page.drawRectangle({ x: MARGIN, y: rowY, width: tableW, height: rowHs[i], color: rgb(0.992, 0.994, 0.994) })
    const serial = String(i + 1).padStart(2, '0')
    const sw = fonts.regular.widthOfTextAtSize(serial, 8.25)
    page.drawText(serial, { x: colX[0] + (colW[0] - sw) / 2, y: rowY + rowHs[i] - 14, size: 8.25, font: fonts.regular, color: row.title ? C.GRAY : rgb(0.82, 0.82, 0.82) })
    wrap(fonts.bold, row.title, colW[1] - 16, 8.75).forEach((line, li) => {
      page.drawText(line, { x: colX[1] + 8, y: rowY + rowHs[i] - 13 - li * 10, size: 8.75, font: fonts.bold, color: C.TEXT })
    })
    wrap(fonts.regular, row.details, colW[2] - 16, 8.25).forEach((line, li) => {
      page.drawText(line, { x: colX[2] + 8, y: rowY + rowHs[i] - 13 - li * 9, size: 8.25, font: fonts.regular, color: C.GRAY })
    })
    if (row.amount) {
      const aw = fonts.bold.widthOfTextAtSize(row.amount, 8.75)
      page.drawText(row.amount, { x: colX[3] + colW[3] - aw - 8, y: rowY + rowHs[i] - 14, size: 8.75, font: fonts.bold, color: C.TEXT })
    }
  })

  // ── Totals panel ──
  const totalsRows: { label: string; value: string; note?: string; tone?: 'discount' | 'highlight' }[] = [
    { label: 'Subtotal', value: inr(baseAmount + addOnsTotal + arrearsAmount) },
  ]
  if (discountAmount > 0) {
    totalsRows.push({ label: `Discount (${discountPctLabel}%)`, value: `- ${inr(discountAmount)}`, tone: 'discount' })
  }
  totalsRows.push({
    label: deadlineLabel ? 'Payable Before Due Date' : fullEndYear ? `Total (Before 31 March ${fullEndYear})` : 'TOTAL',
    note: deadlineLabel,
    value: inr(totalBefore),
  })
  totalsRows.push({
    label: deadlineLabel && fyEndLabel ? 'Payable After Due Date' : deadlineLabel ? 'Payable Amount' : fullEndYear ? 'Payment' : 'Payment After Due',
    note: afterStartLabel && fyEndLabel ? `${afterStartLabel} Till ${fyEndLabel}` : fullEndYear ? `(After 31 March ${fullEndYear})` : undefined,
    value: inr(totalAfter),
    tone: 'highlight',
  })
  let ty = ctx.y - 6
  page.drawText('TOTAL', { x: totalsX, y: ty, size: 9, font: fonts.bold, color: C.TEXT })
  ty -= 16
  for (const row of totalsRows) {
    const hl = row.tone === 'highlight'
    page.drawText(row.label, { x: totalsX, y: ty, size: hl ? 9 : 8, font: fonts.bold, color: hl ? C.SUCCESS : C.TEXT })
    ty -= 12
    if (row.note) {
      page.drawText(row.note, { x: totalsX, y: ty, size: 7.5, font: fonts.regular, color: C.GRAY })
      ty -= 11
    }
    page.drawText(row.value, { x: totalsX, y: ty, size: hl ? 11 : 9, font: fonts.bold, color: hl ? C.SUCCESS : C.TEXT })
    ty -= 18
  }

  // ── Bank details ──
  ctx.y = Math.min(tableY, ty) - 16
  centeredDivider(ctx, d.snapshotUsesSectorConfig ? `PAYMENT OPTIONS - SECTOR ${d.sectorCode || ''}` : 'PAYMENT OPTIONS', 10.2, 10)
  const branchValue = [d.snapshotBranch || '', d.snapshotBranchAddress || ''].filter(Boolean).join(', ')
  const bankRows: [string, string][] = [
    ['Bank', d.snapshotBankName || ''],
    ['Branch', branchValue],
    ['Account Name', d.snapshotAccountName || ''],
    ['Account No.', d.snapshotAccountNo || ''],
    ['IFSC Code', d.snapshotIfscCode || ''],
  ].filter(([, v]) => v.trim() !== '') as [string, string][]
  for (const [label, value] of bankRows) {
    page.drawText(`${label}:`, { x: MARGIN, y: ctx.y, size: 8, font: fonts.bold, color: C.TEXT })
    const wrapped = wrap(fonts.regular, value, CONTENT_W - 130, 8.5)
    wrapped.forEach((line, i) => {
      page.drawText(line, { x: MARGIN + 110, y: ctx.y - i * 11, size: 8.5, font: fonts.regular, color: C.TEXT })
    })
    ctx.y -= Math.max(16, wrapped.length * 11 + 5)
  }
  // QR column omitted in cloud (local asset paths unresolvable) — CHG3-010 dependency, recorded.

  // ── Electronic footer ──
  page.drawText('This is an electronically generated maintenance letter. No signature required.', {
    x: MARGIN, y: 30, size: 8, font: fonts.italic, color: C.GRAY,
  })

  return ctx.doc.save()
}

// ---------------------------------------------------------------------------
// Payment receipt
// ---------------------------------------------------------------------------

export interface ReceiptPdfData {
  paymentId: number
  projectId: number
  receiptNumber: string
  paymentDate: string
  financialYear: string
  ownerName: string
  unitNumber: string
  paymentMode: string
  remarks: string | null
  paymentAmount: number
  projectName: string
  projectCity: string | null
  projectState: string | null
}

/** Read-only DTO assembly. Uses the existing receipt row; never creates one. */
export async function buildReceiptPdfData(paymentId: number, projectIds?: number[] | null): Promise<ReceiptPdfData> {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { unit: true, project: true, receipt: true },
  })
  if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND')
  if (projectIds && !projectIds.includes(payment.projectId)) throw new AppError(403, 'Access denied', 'FORBIDDEN')

  let receiptNumber = payment.receipt?.receiptNumber?.trim() || ''
  let financialYear = payment.receipt?.snapshotFinancialYear || payment.financialYear
  if (!receiptNumber) {
    // Read-only parity note: Electron persists a receipt row here via
    // ensureReceiptRecordForPayment; the cloud PDF endpoint must not mutate
    // business data, so a provisional number is rendered without writing.
    receiptNumber = `REC-${paymentId}`
  }

  return {
    paymentId: payment.id,
    projectId: payment.projectId,
    receiptNumber,
    paymentDate: payment.paymentDate instanceof Date ? payment.paymentDate.toISOString().slice(0, 10) : String(payment.paymentDate),
    financialYear: financialYear || '—',
    ownerName: payment.unit.ownerName,
    unitNumber: payment.unit.unitNumber,
    paymentMode: payment.paymentMode,
    remarks: payment.remarks?.trim() ? payment.remarks.trim() : null,
    paymentAmount: num(payment.paymentAmount),
    projectName: payment.project.name,
    projectCity: payment.project.city,
    projectState: payment.project.state,
  }
}

export async function renderReceiptPdf(d: ReceiptPdfData): Promise<Uint8Array> {
  const ctx = await newCtx()
  const { page, fonts } = ctx

  // ── Banner (letterhead fallback, as Electron does without image files) ──
  const bannerH = 118
  const bannerTop = ctx.y + 4
  const bannerBottom = bannerTop - bannerH
  page.drawRectangle({ x: MARGIN, y: bannerBottom, width: CONTENT_W, height: bannerH, color: rgb(0.98, 0.98, 0.97) })
  // CHG3-010: project letterhead image when uploaded; otherwise the text fallback below.
  const drewReceiptLetterhead = await tryDrawLetterheadImage(ctx, d.projectId, MARGIN, bannerBottom + 4, CONTENT_W, bannerH - 2)
  if (!drewReceiptLetterhead) {
    wrap(fonts.bold, d.projectName || 'Barkat', CONTENT_W - 32, 24).slice(0, 2).forEach((line, i) => {
      page.drawText(line, { x: MARGIN + 18, y: bannerTop - 34 - i * 24, size: 24, font: fonts.bold, color: C.SECONDARY })
    })
    page.drawText('Payment Receipt Statement', { x: MARGIN + 18, y: bannerTop - 58, size: 10, font: fonts.bold, color: C.ACCENT })
  }
  const loc = [d.projectCity, d.projectState].filter(Boolean).join(', ')
  if (loc) {
    page.drawText(loc, { x: MARGIN + 18, y: bannerBottom + 20, size: 8.5, font: fonts.regular, color: C.TEXT })
  }
  ctx.y = bannerBottom - 12
  centeredDivider(ctx, 'PAYMENT RECEIPT', 10.3, 22)

  // ── Detail rows ──
  const modeLabel = d.paymentMode === 'Transfer' ? 'Bank Transfer / UPI' : d.paymentMode || '—'
  const rows: [string, string][] = [
    ['Receipt No.', d.receiptNumber],
    ['Payment Date', fmtDateEN(d.paymentDate)],
    ['Financial Year', d.financialYear || '—'],
    ['Unit Owner', d.ownerName || '—'],
    ['Unit Number', d.unitNumber || '—'],
    ['Payment Mode', modeLabel],
  ]
  for (const [label, value] of rows) {
    page.drawText(label, { x: MARGIN, y: ctx.y, size: 11, font: fonts.regular, color: C.TEXT })
    const vw = fonts.regular.widthOfTextAtSize(value, 11)
    page.drawText(value, { x: PAGE_W - MARGIN - vw, y: ctx.y, size: 11, font: fonts.regular, color: C.TEXT })
    ctx.y -= 8
    page.drawLine({ start: { x: MARGIN, y: ctx.y }, end: { x: PAGE_W - MARGIN, y: ctx.y }, thickness: 0.5, color: C.LIGHT_GRAY })
    ctx.y -= 18
  }
  if (d.remarks) {
    const lines = wrap(fonts.regular, d.remarks, 250, 11)
    page.drawText('Remarks', { x: MARGIN, y: ctx.y, size: 11, font: fonts.regular, color: C.TEXT })
    lines.forEach((line, i) => {
      const lw = fonts.regular.widthOfTextAtSize(line, 11)
      page.drawText(line, { x: PAGE_W - MARGIN - lw, y: ctx.y - i * 14, size: 11, font: fonts.regular, color: C.TEXT })
    })
    ctx.y -= Math.max(8, lines.length * 14 - 6) + 18
  }
  ctx.y -= 8

  // ── Amount Received box ──
  const amountValue = `Rs. ${d.paymentAmount.toLocaleString('en-IN')}`
  page.drawText('Amount Received', { x: MARGIN, y: ctx.y, size: 12, font: fonts.bold, color: C.SUCCESS })
  const avw = fonts.bold.widthOfTextAtSize(amountValue, 14)
  page.drawText(amountValue, { x: PAGE_W - MARGIN - avw, y: ctx.y - 2, size: 14, font: fonts.bold, color: C.SUCCESS })
  ctx.y -= 40

  // ── Footer ──
  page.drawText('This is an electronically generated receipt. No signature required.', {
    x: MARGIN, y: 30, size: 8, font: fonts.italic, color: C.GRAY,
  })

  return ctx.doc.save()
}
