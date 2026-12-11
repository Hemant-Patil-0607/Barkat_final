-- I1 follow-up: receipt counter scope must be NULL-free.
--
-- A nullable financial_year would make the unique key (society_id,
-- financial_year, prefix) treat every NULL as distinct, so ON CONFLICT could
-- never match and two concurrent allocations would create rival counters.
-- '' means "one running series for the society".

UPDATE "receipt_sequences" SET "financial_year" = '' WHERE "financial_year" IS NULL;
ALTER TABLE "receipt_sequences" ALTER COLUMN "financial_year" SET DEFAULT '';
ALTER TABLE "receipt_sequences" ALTER COLUMN "financial_year" SET NOT NULL;
