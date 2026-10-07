-- CreateTable (CHG3-010: private R2 file-asset metadata; bytes live in R2, not here)
CREATE TABLE "file_assets" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER,
    "asset_type" TEXT NOT NULL,
    "original_filename" TEXT,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "checksum" TEXT,
    "uploaded_by" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "file_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_storage_key_key" ON "file_assets"("storage_key");

-- CreateIndex
CREATE INDEX "file_assets_project_id_idx" ON "file_assets"("project_id");

-- CreateIndex
CREATE INDEX "file_assets_asset_type_idx" ON "file_assets"("asset_type");

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
