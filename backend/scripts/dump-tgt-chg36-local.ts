/* CHG3-006 target dumper (THROWAWAY, deleted after gate).
 * Dumps 9 tables as canonical JSON lines to $DUMP_OUT. Canonical spec:
 * int->String | money->2dp | bool->0/1 | ''->null | DATE->YYYY-MM-DD |
 * DATETIME->epoch ms | Decimal->string | null stays null.
 */
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';

const prisma = new PrismaClient();
const OUT = process.env.DUMP_OUT as string;

const M = new Set(['areaSqft', 'penalty', 'penaltyPercentage', 'ratePerSqft', 'gstPercent', 'discountPercentage', 'baseAmount', 'arrears', 'snapshotRatePerSqft', 'snapshotGstPercent', 'snapshotPenaltyPercentage', 'snapshotDiscountPercentage', 'discountAmount', 'finalAmount', 'addonAmount', 'paymentAmount', 'snapshotBaseAmount', 'snapshotArrears', 'snapshotDiscountAmount', 'snapshotLetterTotal', 'amount', 'naTaxRatePerSqft', 'solarContribution', 'cableCharges']);
const B = new Set(['isPaid', 'isSent', 'isEarlyPayment', 'isEnabled', 'snapshotUsesSectorConfig']);
const D = new Set(['dueDate', 'paymentDate', 'receiptDate']);
const DT = new Set(['createdAt', 'generatedDate', 'importDate']);

function canon(k: string, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (M.has(k)) return Number(String(v)).toFixed(2);
  if (B.has(k)) return v ? 1 : 0;
  if (typeof v === 'string' && v === '') return null;
  if (D.has(k)) return (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  if (DT.has(k)) return v instanceof Date ? v.getTime() : new Date(String(v)).getTime();
  if (typeof v === 'object') return String(v);
  return v;
}

const TABLES: Record<string, { model: string; keys: string[]; order?: string }> = {
  projects: { model: 'project', keys: ['id', 'projectCode', 'name', 'location', 'totalUnits', 'address', 'city', 'state', 'pincode', 'status', 'letterheadPath', 'accountName', 'bankName', 'accountNo', 'ifscCode', 'branch', 'branchAddress', 'qrCodePath', 'templateType', 'paymentModes', 'contactEmail', 'contactPhone', 'registrationNo', 'importProfileKey'] },
  units: { model: 'unit', keys: ['id', 'projectId', 'unitNumber', 'sectorCode', 'unitType', 'areaSqft', 'ownerName', 'contactNumber', 'email', 'billingAddress', 'residentAddress', 'penalty', 'penaltyPercentage', 'status', 'createdAt'] },
  sector: { model: 'projectSectorPaymentConfig', keys: ['id', 'projectId', 'sectorCode', 'accountName', 'bankName', 'accountNo', 'ifscCode', 'branch', 'qrCodePath', 'letterheadPath'] },
  rates: { model: 'maintenanceRate', keys: ['id', 'projectId', 'financialYear', 'unitType', 'ratePerSqft', 'gstPercent', 'penaltyPercentage', 'billingFrequency'] },
  slabs: { model: 'maintenanceSlab', keys: ['id', 'rateId', 'dueDate', 'discountPercentage', 'isEarlyPayment'] },
  letters: { model: 'maintenanceLetter', keys: ['id', 'projectId', 'unitId', 'financialYear', 'baseAmount', 'arrears', 'snapshotRatePerSqft', 'snapshotGstPercent', 'snapshotPenaltyPercentage', 'snapshotDiscountPercentage', 'discountAmount', 'finalAmount', 'isPaid', 'isSent', 'dueDate', 'snapshotAccountName', 'snapshotBankName', 'snapshotAccountNo', 'snapshotIfscCode', 'snapshotBranch', 'snapshotBranchAddress', 'snapshotQrCodePath', 'snapshotUsesSectorConfig', 'status', 'pdfPath', 'generatedDate'] },
  addons: { model: 'addOn', keys: ['id', 'letterId', 'addonName', 'addonAmount', 'remarks'] },
  payments: { model: 'payment', keys: ['id', 'projectId', 'unitId', 'letterId', 'paymentDate', 'paymentAmount', 'financialYear', 'paymentMode', 'referenceNumber', 'chequeNumber', 'remarks', 'paymentStatus', 'createdAt'] },
  receipts: { model: 'receipt', keys: ['id', 'paymentId', 'receiptNumber', 'receiptDate', 'snapshotLetterId', 'snapshotFinancialYear', 'snapshotBaseAmount', 'snapshotArrears', 'snapshotDiscountAmount', 'snapshotLetterTotal', 'snapshotAddonsJson'] },
  templates: { model: 'projectAddonTemplate', keys: ['id', 'projectId', 'addonName', 'addonType', 'amount', 'isEnabled', 'sortOrder'] },
  charges: { model: 'projectChargesConfig', keys: ['id', 'projectId', 'naTaxRatePerSqft', 'solarContribution', 'cableCharges', 'penaltyPercentage', 'earlyPaymentDiscountPercentage'] },
  excel: { model: 'excelImportLog', keys: ['id', 'projectId', 'fileName', 'importDate', 'status', 'remarks'] },
  settings: { model: 'setting', keys: ['key', 'value'], order: 'key' },
};

async function main(): Promise<void> {
  const lines: string[] = [];
  for (const [t, spec] of Object.entries(TABLES)) {
    const rows = await (prisma as unknown as Record<string, { findMany: (a: unknown) => Promise<Record<string, unknown>[]> }>)[spec.model]
      .findMany({ orderBy: { [spec.order ?? 'id']: 'asc' } });
    lines.push(`TABLE ${t} rows=${rows.length}`);
    for (const r of rows) {
      const o: Record<string, unknown> = {};
      for (const k of spec.keys) o[k] = canon(k, r[k]);
      lines.push(JSON.stringify(o));
    }
  }
  fs.writeFileSync(OUT, lines.join('\n') + '\n');
  console.log(`DUMPED ${lines.length} lines to ${OUT}`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
