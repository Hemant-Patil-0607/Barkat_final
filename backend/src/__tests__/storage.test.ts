/** CHG3-001 regression lock: storageService must load and behave without R2 keys. */
import { isStorageConfigured, uploadToR2, deleteFromR2, buildKey } from '../services/storageService'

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

  it('mock-uploads without R2 keys', async () => {
    const r = await uploadToR2('receipts/r.pdf', Buffer.from('x'), 'application/pdf')
    expect(r.key).toBe('receipts/r.pdf')
    expect(r.url).toContain('receipts/r.pdf')
  })

  it('delete is a no-op without R2 keys', async () => {
    await expect(deleteFromR2('receipts/r.pdf')).resolves.toBeUndefined()
  })

  it('buildKey sanitizes filenames', () => {
    const k = buildKey('letters', 'a/b c?.pdf')
    expect(k.startsWith('letters/')).toBe(true)
    expect(k.slice('letters/'.length)).not.toMatch(/[\s?/]/)
  })
})
