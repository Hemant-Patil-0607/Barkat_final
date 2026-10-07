/**
 * Private file-asset service (CHG3-010) — letterhead / QR / approved documents.
 *
 * Security model: private R2 bucket, server-side credentials only, keys
 * generated server-side (never trusted from the client), project isolation
 * enforced on every operation.
 *
 * R2 and PostgreSQL are separate systems: upload-then-record uses a
 * compensating R2 delete when metadata persistence fails (documented,
 * not true atomicity). Replacement uploads the new object first, so a
 * failure never loses the existing asset.
 */
import crypto from 'crypto'
import { prisma } from '../db/prisma'
import { AppError } from '../middleware/error'
import { uploadToR2, deleteFromR2, getObjectBuffer, getSignedUrl } from './storageService'

export const ASSET_TYPES = ['letterhead', 'qr', 'document'] as const
export type AssetType = (typeof ASSET_TYPES)[number]

export const MAX_ASSET_BYTES = 10 * 1024 * 1024
export const SIGNED_URL_TTL_SECONDS = 600

interface TypeRule {
  mime: string[]
  ext: string[]
  magic: number[][]
}

const TYPE_RULES: Record<AssetType, TypeRule> = {
  letterhead: {
    mime: ['image/png', 'image/jpeg'],
    ext: ['png', 'jpg', 'jpeg'],
    magic: [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff]],
  },
  qr: {
    mime: ['image/png', 'image/jpeg'],
    ext: ['png', 'jpg', 'jpeg'],
    magic: [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff]],
  },
  document: {
    mime: ['application/pdf'],
    ext: ['pdf'],
    magic: [[0x25, 0x50, 0x44, 0x46]],
  },
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/pdf': 'pdf',
}

function safeBasename(filename: string): string {
  const base = String(filename || '').split(/[\\/]/).pop() || 'file'
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file'
}

export function validateAssetFile(assetType: string, originalFilename: string, mimeType: string, buffer: Buffer): { ext: string } {
  if (!(ASSET_TYPES as readonly string[]).includes(assetType)) {
    throw new AppError(400, `Invalid asset type. Use one of: ${ASSET_TYPES.join(', ')}.`, 'VALIDATION_ERROR')
  }
  const rule = TYPE_RULES[assetType as AssetType]
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'Uploaded file is empty.', 'VALIDATION_ERROR')
  }
  if (buffer.length > MAX_ASSET_BYTES) {
    throw new AppError(413, `File exceeds the ${MAX_ASSET_BYTES / 1024 / 1024}MB limit.`, 'VALIDATION_ERROR')
  }
  const ext = safeBasename(originalFilename).split('.').pop()?.toLowerCase() || ''
  if (!rule.ext.includes(ext)) {
    throw new AppError(400, `Invalid file extension for ${assetType}. Allowed: ${rule.ext.join(', ')}.`, 'VALIDATION_ERROR')
  }
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase()
  if (!rule.mime.includes(mime)) {
    throw new AppError(400, `Invalid file type for ${assetType}.`, 'VALIDATION_ERROR')
  }
  const magicOk = rule.magic.some((sig) => sig.every((b, i) => buffer[i] === b))
  if (!magicOk) {
    throw new AppError(400, 'File content does not match its type (signature mismatch).', 'VALIDATION_ERROR')
  }
  return { ext: MIME_TO_EXT[mime] }
}

export function buildAssetKey(projectId: number, assetType: AssetType, ext: string): string {
  return `projects/${projectId}/assets/${assetType}/${crypto.randomUUID()}.${ext}`
}

function checksum(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

async function ensureProjectAccess(projectId: number, projectIds?: number[] | null): Promise<void> {
  if (!Number.isFinite(projectId) || projectId <= 0) {
    throw new AppError(400, 'Valid projectId is required', 'VALIDATION_ERROR')
  }
  if (projectIds && !projectIds.includes(projectId)) {
    throw new AppError(403, 'Access denied', 'FORBIDDEN')
  }
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!project) throw new AppError(404, `Project ID ${projectId} does not exist`, 'NOT_FOUND')
}

export interface AssetRecord {
  id: number
  projectId: number | null
  assetType: string
  originalFilename: string | null
  mimeType: string
  sizeBytes: number
  storageKey: string
  checksum: string | null
  uploadedBy: string | null
  createdAt: Date
}

/**
 * Upload a new asset: validate → R2 put → metadata record.
 * Compensating R2 delete when the metadata write fails (no orphan objects).
 */
export async function uploadAsset(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  projectId: number,
  assetType: string,
  uploadedBy?: string,
  projectIds?: number[] | null,
): Promise<AssetRecord> {
  await ensureProjectAccess(projectId, projectIds)
  const { ext } = validateAssetFile(assetType, originalFilename, mimeType, buffer)
  const key = buildAssetKey(projectId, assetType as AssetType, ext)
  await uploadToR2(key, buffer, mimeType.split(';')[0].trim().toLowerCase())
  try {
    const asset = await prisma.fileAsset.create({
      data: {
        projectId,
        assetType,
        originalFilename: safeBasename(originalFilename),
        mimeType: mimeType.split(';')[0].trim().toLowerCase(),
        sizeBytes: buffer.length,
        storageKey: key,
        checksum: checksum(buffer),
        uploadedBy: uploadedBy ?? null,
      },
    })
    return asset as unknown as AssetRecord
  } catch (e) {
    try { await deleteFromR2(key) } catch { /* best-effort cleanup */ }
    throw e
  }
}

async function loadAsset(id: number, projectIds?: number[] | null): Promise<AssetRecord> {
  const asset = (await prisma.fileAsset.findUnique({ where: { id } })) as unknown as AssetRecord | null
  if (!asset) throw new AppError(404, 'Asset not found', 'NOT_FOUND')
  if (asset.projectId != null && projectIds && !projectIds.includes(asset.projectId)) {
    throw new AppError(403, 'Access denied', 'FORBIDDEN')
  }
  return asset
}

/**
 * Replace an asset's bytes: new object first, then metadata, then delete old.
 * A failure never loses the existing asset.
 */
export async function replaceAsset(
  id: number,
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  uploadedBy?: string,
  projectIds?: number[] | null,
): Promise<AssetRecord> {
  const asset = await loadAsset(id, projectIds)
  if (asset.projectId == null) throw new AppError(400, 'System asset replacement is not supported', 'VALIDATION_ERROR')
  await ensureProjectAccess(asset.projectId, projectIds)
  const { ext } = validateAssetFile(asset.assetType, originalFilename, mimeType, buffer)
  const key = buildAssetKey(asset.projectId, asset.assetType as AssetType, ext)
  await uploadToR2(key, buffer, mimeType.split(';')[0].trim().toLowerCase())
  const oldKey = asset.storageKey
  try {
    const updated = await prisma.fileAsset.update({
      where: { id },
      data: {
        originalFilename: safeBasename(originalFilename),
        mimeType: mimeType.split(';')[0].trim().toLowerCase(),
        sizeBytes: buffer.length,
        storageKey: key,
        checksum: checksum(buffer),
        uploadedBy: uploadedBy ?? asset.uploadedBy,
      },
    })
    try { await deleteFromR2(oldKey) } catch { /* orphan tolerated */ }
    return updated as unknown as AssetRecord
  } catch (e) {
    try { await deleteFromR2(key) } catch { /* best-effort cleanup */ }
    throw e
  }
}

/** Delete metadata first, then the object (tolerant R2 delete). */
export async function deleteAsset(id: number, projectIds?: number[] | null): Promise<void> {
  const asset = await loadAsset(id, projectIds)
  await prisma.fileAsset.delete({ where: { id } })
  try { await deleteFromR2(asset.storageKey) } catch { /* already gone or transient */ }
}

export async function listAssets(projectId: number, projectIds?: number[] | null): Promise<AssetRecord[]> {
  await ensureProjectAccess(projectId, projectIds)
  const rows = await prisma.fileAsset.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } })
  return rows as unknown as AssetRecord[]
}

/** Short-lived signed download URL. Server resolves id → stored key; never client keys. */
export async function getAssetDownloadUrl(id: number, projectIds?: number[] | null, ttlSeconds = SIGNED_URL_TTL_SECONDS): Promise<{ url: string; expiresIn: number }> {
  const asset = await loadAsset(id, projectIds)
  const url = await getSignedUrl(asset.storageKey, ttlSeconds)
  return { url, expiresIn: Math.max(60, Math.min(ttlSeconds, 3600)) }
}

/** Latest asset bytes for a project+type (PDF embedding). Null when absent. */
export async function getLatestAssetBuffer(projectId: number, assetType: AssetType): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const asset = (await prisma.fileAsset.findFirst({
    where: { projectId, assetType },
    orderBy: { createdAt: 'desc' },
  })) as unknown as AssetRecord | null
  if (!asset) return null
  try {
    const { body, contentType } = await getObjectBuffer(asset.storageKey)
    return { bytes: body, mimeType: contentType }
  } catch {
    return null
  }
}

/** Resolve a stored file reference. `r2:<id>` → asset bytes; anything else → null (legacy local paths stay unreadable in cloud, existing fallback applies). */
export async function resolveStoredReference(ref: string | null | undefined): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const m = String(ref || '').trim().match(/^r2:(\d+)$/)
  if (!m) return null
  const asset = (await prisma.fileAsset.findUnique({ where: { id: Number(m[1]) } })) as unknown as AssetRecord | null
  if (!asset) return null
  try {
    const { body, contentType } = await getObjectBuffer(asset.storageKey)
    return { bytes: body, mimeType: contentType }
  } catch {
    return null
  }
}
