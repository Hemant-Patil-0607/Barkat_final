/* CHG3-013 T4 fixture (THROWAWAY, deleted after gate). Creates a stored-zero
 * arrears letter for 2026-27 on a unit lacking one, in the EPHEMERAL
 * validation database only. Never touches sqlite. */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const unit = await prisma.unit.findFirst({
    where: {
      projectId: 1012,
      maintenanceLetters: { none: { financialYear: '2026-27' } },
    },
    orderBy: { id: 'asc' },
  })
  if (!unit) throw new Error('no fixture unit available')
  const letter = await prisma.maintenanceLetter.create({
    data: {
      projectId: 1012,
      unitId: unit.id,
      financialYear: '2026-27',
      baseAmount: 5000,
      arrears: 0,
      discountAmount: 0,
      finalAmount: 5000,
      status: 'Generated',
      isPaid: false,
      isSent: false,
    },
  })
  console.log(JSON.stringify({ fixtureLetterId: letter.id, unitId: unit.id }))
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
