-- CreateTable
CREATE TABLE "projects" (
    "id" SERIAL NOT NULL,
    "project_code" TEXT,
    "name" TEXT NOT NULL,
    "location" TEXT,
    "total_units" INTEGER,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "letterhead_path" TEXT,
    "account_name" TEXT,
    "bank_name" TEXT,
    "account_no" TEXT,
    "ifsc_code" TEXT,
    "branch" TEXT,
    "branch_address" TEXT,
    "qr_code_path" TEXT,
    "template_type" TEXT DEFAULT 'standard',
    "payment_modes" TEXT DEFAULT 'Cheque/Cash/Online Transfer',
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "registration_no" TEXT,
    "import_profile_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "unit_number" TEXT NOT NULL,
    "sector_code" TEXT,
    "unit_type" TEXT NOT NULL DEFAULT 'Bungalow',
    "area_sqft" DECIMAL(12,2) NOT NULL,
    "owner_name" TEXT NOT NULL,
    "contact_number" TEXT,
    "email" TEXT,
    "billing_address" TEXT,
    "resident_address" TEXT,
    "penalty" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "penalty_percentage" DECIMAL(5,2),
    "status" TEXT NOT NULL DEFAULT 'Sold',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_sector_payment_configs" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "sector_code" TEXT NOT NULL,
    "account_name" TEXT,
    "bank_name" TEXT,
    "account_no" TEXT,
    "ifsc_code" TEXT,
    "branch" TEXT,
    "qr_code_path" TEXT,
    "letterhead_path" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_sector_payment_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_addon_templates" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "addon_name" TEXT NOT NULL,
    "addon_type" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_addon_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_charges_config" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "na_tax_rate_per_sqft" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "solar_contribution" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cable_charges" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "penalty_percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "penalty_label" TEXT NOT NULL DEFAULT 'Penalty',
    "early_payment_discount_percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_charges_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_rates" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "financial_year" TEXT NOT NULL,
    "unit_type" TEXT NOT NULL DEFAULT 'Bungalow',
    "rate_per_sqft" DECIMAL(10,4) NOT NULL,
    "gst_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "penalty_percentage" DECIMAL(5,2),
    "billing_frequency" TEXT NOT NULL DEFAULT 'YEARLY',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_slabs" (
    "id" SERIAL NOT NULL,
    "rate_id" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "discount_percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "is_early_payment" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "maintenance_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_letters" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "unit_id" INTEGER NOT NULL,
    "financial_year" TEXT NOT NULL,
    "base_amount" DECIMAL(12,2) NOT NULL,
    "arrears" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "snapshot_rate_per_sqft" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "snapshot_gst_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "snapshot_penalty_percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "snapshot_discount_percentage" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "final_amount" DECIMAL(12,2) NOT NULL,
    "is_paid" BOOLEAN NOT NULL DEFAULT false,
    "is_sent" BOOLEAN NOT NULL DEFAULT false,
    "due_date" DATE,
    "snapshot_account_name" TEXT,
    "snapshot_bank_name" TEXT,
    "snapshot_account_no" TEXT,
    "snapshot_ifsc_code" TEXT,
    "snapshot_branch" TEXT,
    "snapshot_branch_address" TEXT,
    "snapshot_qr_code_path" TEXT,
    "snapshot_uses_sector_config" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'Generated',
    "pdf_path" TEXT,
    "generated_date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pdf_storage_key" TEXT,
    "pdf_storage_url" TEXT,

    CONSTRAINT "maintenance_letters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "add_ons" (
    "id" SERIAL NOT NULL,
    "letter_id" INTEGER NOT NULL,
    "addon_name" TEXT NOT NULL,
    "addon_amount" DECIMAL(12,2) NOT NULL,
    "remarks" TEXT,

    CONSTRAINT "add_ons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "unit_id" INTEGER NOT NULL,
    "letter_id" INTEGER,
    "payment_date" DATE NOT NULL,
    "payment_amount" DECIMAL(12,2) NOT NULL,
    "financial_year" TEXT NOT NULL,
    "payment_mode" TEXT NOT NULL,
    "reference_number" TEXT,
    "cheque_number" TEXT,
    "remarks" TEXT,
    "payment_status" TEXT NOT NULL DEFAULT 'Received',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gateway" TEXT,
    "gateway_order_id" TEXT,
    "gateway_payment_id" TEXT,
    "gateway_reference" TEXT,
    "gateway_signature" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "gateway_status" TEXT,
    "paid_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "idempotency_key" TEXT,
    "webhook_received_at" TIMESTAMPTZ(6),
    "webhook_payload" JSONB,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "receipt_date" DATE NOT NULL,
    "snapshot_letter_id" INTEGER,
    "snapshot_financial_year" TEXT,
    "snapshot_base_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "snapshot_arrears" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "snapshot_discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "snapshot_letter_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "snapshot_addons_json" TEXT,
    "pdf_storage_key" TEXT,
    "pdf_storage_url" TEXT,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "excel_import_log" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER,
    "file_name" TEXT,
    "import_date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT,
    "remarks" TEXT,

    CONSTRAINT "excel_import_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" TEXT,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "email_verified_at" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "description" TEXT,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_project_access" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_project_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT,
    "entity_id" TEXT,
    "project_id" INTEGER,
    "details" JSONB,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_links" (
    "id" TEXT NOT NULL,
    "project_id" INTEGER NOT NULL,
    "unit_id" INTEGER NOT NULL,
    "letter_id" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'active',
    "expires_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "gateway_order_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_logs" (
    "id" TEXT NOT NULL,
    "project_id" INTEGER,
    "unit_id" INTEGER,
    "payment_id" INTEGER,
    "user_id" TEXT,
    "recipient_phone" TEXT NOT NULL,
    "template_name" TEXT,
    "message_type" TEXT NOT NULL,
    "wam_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "failure_reason" TEXT,
    "storage_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_logs" (
    "id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "storage_key" TEXT,
    "storage_url" TEXT,
    "size_bytes" BIGINT,
    "checksum" TEXT,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "triggered_by" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_at" TIMESTAMPTZ(6),

    CONSTRAINT "backup_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_RolePermissions" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_RolePermissions_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_project_code_key" ON "projects"("project_code");

-- CreateIndex
CREATE INDEX "units_project_id_idx" ON "units"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "units_project_id_unit_number_key" ON "units"("project_id", "unit_number");

-- CreateIndex
CREATE UNIQUE INDEX "project_sector_payment_configs_project_id_sector_code_key" ON "project_sector_payment_configs"("project_id", "sector_code");

-- CreateIndex
CREATE UNIQUE INDEX "project_charges_config_project_id_key" ON "project_charges_config"("project_id");

-- CreateIndex
CREATE INDEX "maintenance_rates_project_id_financial_year_idx" ON "maintenance_rates"("project_id", "financial_year");

-- CreateIndex
CREATE INDEX "maintenance_letters_project_id_idx" ON "maintenance_letters"("project_id");

-- CreateIndex
CREATE INDEX "maintenance_letters_unit_id_idx" ON "maintenance_letters"("unit_id");

-- CreateIndex
CREATE INDEX "maintenance_letters_financial_year_idx" ON "maintenance_letters"("financial_year");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_letters_unit_id_financial_year_key" ON "maintenance_letters"("unit_id", "financial_year");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_project_id_idx" ON "payments"("project_id");

-- CreateIndex
CREATE INDEX "payments_unit_id_idx" ON "payments"("unit_id");

-- CreateIndex
CREATE INDEX "payments_letter_id_idx" ON "payments"("letter_id");

-- CreateIndex
CREATE INDEX "payments_gateway_order_id_idx" ON "payments"("gateway_order_id");

-- CreateIndex
CREATE INDEX "payments_gateway_payment_id_idx" ON "payments"("gateway_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_payment_id_key" ON "receipts"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_receipt_number_key" ON "receipts"("receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_user_id_role_id_key" ON "user_roles"("user_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_project_access_user_id_project_id_key" ON "user_project_access"("user_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_idx" ON "audit_logs"("user_id");

-- CreateIndex
CREATE INDEX "audit_logs_project_id_idx" ON "audit_logs"("project_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_links_token_key" ON "payment_links"("token");

-- CreateIndex
CREATE INDEX "payment_links_project_id_idx" ON "payment_links"("project_id");

-- CreateIndex
CREATE INDEX "payment_links_unit_id_idx" ON "payment_links"("unit_id");

-- CreateIndex
CREATE INDEX "payment_links_letter_id_idx" ON "payment_links"("letter_id");

-- CreateIndex
CREATE INDEX "payment_links_token_idx" ON "payment_links"("token");

-- CreateIndex
CREATE INDEX "whatsapp_logs_project_id_idx" ON "whatsapp_logs"("project_id");

-- CreateIndex
CREATE INDEX "whatsapp_logs_status_idx" ON "whatsapp_logs"("status");

-- CreateIndex
CREATE INDEX "whatsapp_logs_created_at_idx" ON "whatsapp_logs"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

-- CreateIndex
CREATE INDEX "backup_logs_created_at_idx" ON "backup_logs"("created_at");

-- CreateIndex
CREATE INDEX "_RolePermissions_B_index" ON "_RolePermissions"("B");

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_sector_payment_configs" ADD CONSTRAINT "project_sector_payment_configs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_addon_templates" ADD CONSTRAINT "project_addon_templates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_charges_config" ADD CONSTRAINT "project_charges_config_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_rates" ADD CONSTRAINT "maintenance_rates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_slabs" ADD CONSTRAINT "maintenance_slabs_rate_id_fkey" FOREIGN KEY ("rate_id") REFERENCES "maintenance_rates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_letters" ADD CONSTRAINT "maintenance_letters_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_letters" ADD CONSTRAINT "maintenance_letters_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "add_ons" ADD CONSTRAINT "add_ons_letter_id_fkey" FOREIGN KEY ("letter_id") REFERENCES "maintenance_letters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_letter_id_fkey" FOREIGN KEY ("letter_id") REFERENCES "maintenance_letters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "excel_import_log" ADD CONSTRAINT "excel_import_log_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_project_access" ADD CONSTRAINT "user_project_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_project_access" ADD CONSTRAINT "user_project_access_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_logs" ADD CONSTRAINT "whatsapp_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_logs" ADD CONSTRAINT "whatsapp_logs_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_RolePermissions" ADD CONSTRAINT "_RolePermissions_A_fkey" FOREIGN KEY ("A") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_RolePermissions" ADD CONSTRAINT "_RolePermissions_B_fkey" FOREIGN KEY ("B") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
