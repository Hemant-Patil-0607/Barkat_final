/* CHG3-004 target verifier (THROWAWAY, deleted after gate). Prints one JSON line. */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function count(m: string): Promise<number> {
  return (prisma as unknown as Record<string, { count: () => Promise<number> }>)[m].count();
}

async function sum(model: string, field: string): Promise<string> {
  const r = await (prisma as unknown as Record<string, { aggregate: (a: unknown) => Promise<{ _sum: Record<string, unknown> }> }>)[model]
    .aggregate({ _sum: { [field]: true } });
  const v = r._sum[field];
  return v === null || v === undefined ? '0' : Number(String(v)).toFixed(2);
}

async function q(sql: string): Promise<number> {
  const rows = (await prisma.$queryRawUnsafe(sql)) as { count: bigint }[];
  return Number(rows[0].count);
}

async function main(): Promise<void> {
  const out: Record<string, unknown> = {};
  for (const m of ['project', 'unit', 'projectSectorPaymentConfig', 'maintenanceRate', 'maintenanceSlab', 'maintenanceLetter', 'addOn', 'payment', 'receipt']) {
    out[`c_${m}`] = await count(m);
  }
  out.sum_letters_final = await sum('maintenanceLetter', 'finalAmount');
  out.sum_letters_base = await sum('maintenanceLetter', 'baseAmount');
  out.sum_letters_arrears = await sum('maintenanceLetter', 'arrears');
  out.sum_letters_disc = await sum('maintenanceLetter', 'discountAmount');
  out.sum_addons = await sum('addOn', 'addonAmount');
  out.sum_payments = await sum('payment', 'paymentAmount');
  out.orph_letters_unit = await q('SELECT count(*) FROM maintenance_letters l LEFT JOIN units u ON u.id=l.unit_id WHERE u.id IS NULL');
  out.orph_letters_proj = await q('SELECT count(*) FROM maintenance_letters l LEFT JOIN projects p ON p.id=l.project_id WHERE p.id IS NULL');
  out.orph_addons = await q('SELECT count(*) FROM add_ons a LEFT JOIN maintenance_letters l ON l.id=a.letter_id WHERE l.id IS NULL');
  out.orph_pay_unit = await q('SELECT count(*) FROM payments p LEFT JOIN units u ON u.id=p.unit_id WHERE u.id IS NULL');
  out.orph_receipt = await q('SELECT count(*) FROM receipts r LEFT JOIN payments p ON p.id=r.payment_id WHERE p.id IS NULL');
  const unitIds = (await prisma.$queryRawUnsafe('SELECT string_agg(id::text,\',\' ORDER BY id) AS s FROM units')) as { s: string }[];
  out.unit_ids = unitIds[0].s;
  const letterIds = (await prisma.$queryRawUnsafe('SELECT string_agg(id::text,\',\' ORDER BY id) AS s FROM maintenance_letters')) as { s: string }[];
  out.letter_ids = letterIds[0].s;
  console.log(JSON.stringify(out));
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
