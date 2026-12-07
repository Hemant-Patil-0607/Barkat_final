-- CHG3-016: Manual + Direct-UPI payments. Razorpay removed from active processing.
-- Additive only: historical gateway columns on "payments" are preserved untouched
-- (read-only audit trail); no financial rows are deleted or rewritten.

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "reversal_reason" TEXT,
ADD COLUMN     "reversed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reversed_by_id" TEXT,
ADD COLUMN     "verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "verified_by_id" TEXT;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'active',
ADD COLUMN     "voided_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "payment_links" ADD COLUMN     "utr" TEXT,
ADD COLUMN     "utr_submitted_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "society_payment_configs" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "upi_id" TEXT,
    "payee_name" TEXT,
    "bank_description" TEXT,
    "qr_code_path" TEXT,
    "instructions" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "society_payment_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "society_payment_configs_project_id_key" ON "society_payment_configs"("project_id");

-- CreateIndex
CREATE INDEX "payments_project_id_reference_number_idx" ON "payments"("project_id", "reference_number");

-- AddForeignKey
ALTER TABLE "society_payment_configs" ADD CONSTRAINT "society_payment_configs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
