ALTER TABLE "whatsapp_logs"
  ADD COLUMN "provider_response" JSONB,
  ADD COLUMN "message_params" JSONB,
  ADD COLUMN "attempt_count" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "last_attempt_at" TIMESTAMPTZ(6),
  ADD COLUMN "next_retry_at" TIMESTAMPTZ(6);

CREATE INDEX "whatsapp_logs_next_retry_at_idx" ON "whatsapp_logs"("next_retry_at");
