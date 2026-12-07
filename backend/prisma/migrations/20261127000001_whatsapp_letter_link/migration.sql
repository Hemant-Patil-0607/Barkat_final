ALTER TABLE "whatsapp_logs" ADD COLUMN "letter_id" INTEGER;
CREATE INDEX "whatsapp_logs_letter_id_idx" ON "whatsapp_logs"("letter_id");
