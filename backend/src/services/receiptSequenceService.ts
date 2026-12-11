import { AppError } from '../middleware/error'

/**
 * Atomic, transactional receipt numbering (approved requirement).
 *
 * MAX(receipt_number) + 1 is unsafe: two cashiers recording a payment at the
 * same moment read the same maximum and both write the same number. The
 * counter below is allocated by a single INSERT .. ON CONFLICT DO UPDATE
 * RETURNING inside the caller's transaction, so PostgreSQL serialises the
 * allocation and every receipt gets a distinct number.
 *
 * Numbers are unique per society (approved A3). \'\' as financial_year means
 * one running series for the whole society; passing a year (e.g. 2025-26)
 * gives financial-year-aware numbering for societies whose accounting policy
 * requires it.
 *
 * NOTE: the receipt issuing path still uses the legacy global MAX+1 in
 * paymentService. Switching it over — which also relaxes receipts.receipt_number
 * from global to per-society uniqueness — is part of the financial increment so
 * that the change can be validated with its own migration and regression run.
 */

type CountedClient = {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => Promise<T>
}

export interface AllocatedReceiptNumber {
  receiptNumber: string
  sequence: number
  financialYear: string
  prefix: string
}

export function formatReceiptNumber(prefix: string, sequence: number): string {
  return `${prefix}-${String(sequence).padStart(4, '0')}`
}

/**
 * Allocate the next receipt number for a society.
 * Must be called with the same transaction client that writes the receipt.
 */
export async function allocateReceiptNumber(
  client: CountedClient,
  params: { societyId: string; financialYear?: string | null; prefix?: string }
): Promise<AllocatedReceiptNumber> {
  if (!params.societyId)
    throw new AppError(
      400,
      'societyId is required to allocate a receipt number',
      'VALIDATION_ERROR'
    )
  const prefix = params.prefix ?? 'REC'
  const financialYear = params.financialYear ?? ''

  // Single statement: insert the first allocation at 2 and return 1, or bump
  // an existing counter and return the new value. The row lock acquired by the
  // upsert is held until the caller's transaction commits.
  const rows = await client.$queryRawUnsafe<Array<{ next_number: number }>>(
    `INSERT INTO "receipt_sequences" ("id", "society_id", "financial_year", "prefix", "next_number", "updated_at")
     VALUES (gen_random_uuid(), $1, $2, $3, 2, CURRENT_TIMESTAMP)
     ON CONFLICT ("society_id", "financial_year", "prefix")
     DO UPDATE SET "next_number" = "receipt_sequences"."next_number" + 1, "updated_at" = CURRENT_TIMESTAMP
     RETURNING "next_number"`,
    params.societyId,
    financialYear,
    prefix
  )

  const next = rows[0]?.next_number
  if (!next)
    throw new AppError(500, 'Receipt sequence allocation returned no row', 'INTERNAL_ERROR')
  const sequence = next - 1
  return { receiptNumber: formatReceiptNumber(prefix, sequence), sequence, financialYear, prefix }
}

/**
 * Raise a society's counter above the numbers it already issued (used when a
 * society switches from the legacy MAX+1 path to the counter). Never lowers
 * the counter, so it is safe to run repeatedly.
 */
export async function ensureSequenceCoversExisting(
  client: CountedClient,
  params: { societyId: string; prefix?: string }
): Promise<void> {
  const prefix = params.prefix ?? 'REC'
  await client.$queryRawUnsafe(
    `INSERT INTO "receipt_sequences" ("id", "society_id", "financial_year", "prefix", "next_number", "updated_at")
     SELECT gen_random_uuid(), $1, '', $2, COALESCE(MAX(CAST(SUBSTR(r."receipt_number", LENGTH($2) + 2) AS INTEGER)), 0) + 1, CURRENT_TIMESTAMP
     FROM "receipts" r
     JOIN "payments" p ON p."id" = r."payment_id"
     JOIN "societies" s ON s."project_id" = p."project_id"
     WHERE s."id" = $1 AND r."receipt_number" LIKE $2 || '-%'
     ON CONFLICT ("society_id", "financial_year", "prefix")
     DO UPDATE SET "next_number" = GREATEST("receipt_sequences"."next_number", EXCLUDED."next_number"), "updated_at" = CURRENT_TIMESTAMP`,
    params.societyId,
    prefix
  )
}
