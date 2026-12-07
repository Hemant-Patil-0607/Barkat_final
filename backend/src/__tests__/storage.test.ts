/** CHG3-001 regression lock: storageService must load and behave without R2 keys. */
import { isStorageConfigured, uploadToR2, deleteFromR2, buildKey, getObjectBuffer, getSignedUrl } from '../services/storageService'

const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL']
let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = {}
  for (const k of R2_KEYS) { saved[k] = process.env[k]; delete process.env[k] }
})

afterEach(() => {
  for (const k of R2_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k] as string
  }
})

describe('CHG3-001 storageService', () => {
  it('reports unconfigured without R2 keys', () => {
    expect(isStorageConfigured()).toBe(false)
  })

  it('fails closed without R2 keys', async () => {
    await expect(uploadToR2('receipts/r.pdf', Buffer.from('x'), 'application/pdf')).rejects.toThrow('R2 not configured')
  })

  it('delete is a no-op without R2 keys', async () => {
    await expect(deleteFromR2('receipts/r.pdf')).resolves.toBeUndefined()
  })

  it('download and signed URLs fail closed without R2 keys', async () => {
    await expect(getObjectBuffer('receipts/r.pdf')).rejects.toThrow('R2 not configured')
    await expect(getSignedUrl('receipts/r.pdf')).rejects.toThrow('R2 not configured')
  })

  it('presigns a short-lived private URL offline without leaking credentials', async () => {
    process.env.R2_ACCOUNT_ID = 'test-account'
    process.env.R2_ACCESS_KEY_ID = 'test-access-key'
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-value'
    process.env.R2_BUCKET = 'barkat-storage'

    const url = await getSignedUrl('receipts/r.pdf', 99_999)
    expect(url).toContain('test-account.r2.cloudflarestorage.com')
    expect(url).toContain('X-Amz-Signature=')
    expect(url).toContain('X-Amz-Expires=3600')
    // The presigned query carries the access-key id (standard SigV4) but must
    // never carry the secret key.
    expect(url).not.toContain('test-secret-value')
  })

  it('buildKey sanitizes filenames', () => {
    const k = buildKey('letters', 'a/b c?.pdf')
    expect(k.startsWith('letters/')).toBe(true)
    expect(k.slice('letters/'.length)).not.toMatch(/[\s?/]/)
  })
})
