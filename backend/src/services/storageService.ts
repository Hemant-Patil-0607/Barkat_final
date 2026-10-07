/**
 * Cloud Storage — Cloudflare R2 (S3-compatible).
 * Stores PDFs (letters, receipts) and backup files.
 * Falls back to no-op when R2 is not configured, so dev works without keys.
 */

import crypto from 'crypto'

export interface UploadResult {
  key: string
  url: string
}

function getR2Config(): { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicUrl: string } | null {
  const accountId = process.env.R2_ACCOUNT_ID
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  const bucket = process.env.R2_BUCKET ?? 'barkat-storage'
  const publicUrl = process.env.R2_PUBLIC_URL ?? ''
  if (!accountId || !accessKeyId || !secretAccessKey) return null
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl }
}

export function isStorageConfigured(): boolean {
  return getR2Config() !== null
}

/**
 * Upload a buffer to R2. Requires `npm install @aws-sdk/client-s3` before deployment.
 * In dev without R2 keys, returns a mock URL and logs a warning.
 */
export async function uploadToR2(key: string, body: Buffer, contentType: string): Promise<UploadResult> {
  const cfg = getR2Config()
  if (!cfg) {
    console.warn('[STORAGE] R2 not configured — mock upload for key:', key)
    const mockUrl = `https://mock-storage.local/${key}`
    return { key, url: mockUrl }
  }

  // Lazy import so backend runs without @aws-sdk/client-s3 in dev
  let S3Client: unknown, PutObjectCommand: unknown
  try {
    const sdk = await import('@aws-sdk/client-s3')
    S3Client = sdk.S3Client
    PutObjectCommand = sdk.PutObjectCommand
  } catch {
    console.warn('[STORAGE] @aws-sdk/client-s3 not installed — mock upload for key:', key)
    return { key, url: `${cfg.publicUrl}/${key}` || `https://${cfg.bucket}.${cfg.accountId}.r2.cloudflarestorage.com/${key}` }
  }

  const client = new (S3Client as new (opts: Record<string, unknown>) => { send: (cmd: unknown) => Promise<void> })({
    region: 'auto',
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  })

  await client.send(new (PutObjectCommand as new (params: Record<string, unknown>) => unknown)({
    Bucket: cfg.bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
  }))

  const url = cfg.publicUrl ? `${cfg.publicUrl.replace(/\/$/, '')}/${key}` : `https://${cfg.bucket}.${cfg.accountId}.r2.cloudflarestorage.com/${key}`
  return { key, url }
}

export async function deleteFromR2(key: string): Promise<void> {
  const cfg = getR2Config()
  if (!cfg) return
  try {
    const { S3Client, DeleteObjectCommand } = await import('@aws-sdk/client-s3')
    const client = new S3Client({
      region: 'auto',
      endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    } as never)
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key } as never))
  } catch { /* ignore */ }
}

function requireR2Config(): { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicUrl: string } {
  const cfg = getR2Config()
  if (!cfg) throw new Error('R2 not configured — set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY')
  return cfg
}

/**
 * Download an object from the private R2 bucket (CHG3-010).
 * Throws when R2 is not configured; callers decide fallback behavior.
 */
export async function getObjectBuffer(key: string): Promise<{ body: Buffer; contentType: string }> {
  const cfg = requireR2Config()
  const { S3Client, GetObjectCommand } = await import('@aws-sdk/client-s3')
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  } as never)
  const res = (await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key } as never))) as unknown as {
    Body: { transformToByteArray?: () => Promise<Uint8Array> } | Uint8Array | Buffer
    ContentType?: string
  }
  const raw = res.Body
  const bytes =
    raw && typeof (raw as { transformToByteArray?: unknown }).transformToByteArray === 'function'
      ? Buffer.from(await (raw as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray())
      : Buffer.from(raw as Uint8Array)
  return { body: bytes, contentType: res.ContentType || 'application/octet-stream' }
}

/**
 * Short-lived signed download URL for a private object (CHG3-010).
 * Default 10 minutes. Never expose keys or credentials — URL only.
 */
export async function getSignedUrl(key: string, expiresInSeconds = 600): Promise<string> {
  const cfg = requireR2Config()
  const { S3Client, GetObjectCommand } = await import('@aws-sdk/client-s3')
  const { getSignedUrl: presign } = await import('@aws-sdk/s3-request-presigner')
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  } as never)
  return presign(client as never, new GetObjectCommand({ Bucket: cfg.bucket, Key: key } as never), {
    expiresIn: Math.max(60, Math.min(expiresInSeconds, 3600)),
  })
}

export function buildKey(prefix: string, filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_')
  return `${prefix}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safe}`
}
