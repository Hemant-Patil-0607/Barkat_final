/** CHG3-010: file-asset validation, key safety, authz, cleanup unit tests. */
import crypto from 'crypto'

jest.mock('../db/prisma', () => ({
  prisma: {
    project: { findUnique: jest.fn() },
    fileAsset: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  },
}))

const storageMocks = {
  uploadToR2: jest.fn(),
  deleteFromR2: jest.fn(),
  getObjectBuffer: jest.fn(),
  getSignedUrl: jest.fn(),
}
jest.mock('../services/storageService', () => storageMocks)

import { prisma } from '../db/prisma'
import {
  validateAssetFile,
  buildAssetKey,
  uploadAsset,
  replaceAsset,
  deleteAsset,
  listAssets,
  getAssetDownloadUrl,
  MAX_ASSET_BYTES,
} from '../services/fileAssetService'

const P = prisma as unknown as Record<string, Record<string, jest.Mock>>

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imgdata')])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('imgdata')])
const PDF = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.from('data')])
const EXE = Buffer.from('MZ fake binary')

describe('CHG3-010 validation matrix', () => {
  it('accepts png/jpeg/pdf with matching signatures', () => {
    expect(validateAssetFile('letterhead', 'head.png', 'image/png', PNG)).toEqual({ ext: 'png' })
    expect(validateAssetFile('qr', 'qr.JPG', 'image/jpeg', JPG)).toEqual({ ext: 'jpg' })
    expect(validateAssetFile('document', 'doc.pdf', 'application/pdf', PDF)).toEqual({ ext: 'pdf' })
  })

  it('rejects unknown asset type', () => {
    expect(() => validateAssetFile('video', 'v.mp4', 'video/mp4', PDF)).toThrow('Invalid asset type')
  })

  it('rejects empty and oversized files', () => {
    expect(() => validateAssetFile('qr', 'q.png', 'image/png', Buffer.alloc(0))).toThrow('empty')
    expect(() => validateAssetFile('qr', 'q.png', 'image/png', Buffer.alloc(MAX_ASSET_BYTES + 1))).toThrow('exceeds')
  })

  it('rejects wrong extension, wrong MIME, and magic mismatch (spoofing)', () => {
    expect(() => validateAssetFile('qr', 'q.exe', 'image/png', PNG)).toThrow('extension')
    expect(() => validateAssetFile('qr', 'q.png', 'application/pdf', PNG)).toThrow('Invalid file type')
    expect(() => validateAssetFile('qr', 'q.png', 'image/png', EXE)).toThrow('signature mismatch')
    expect(() => validateAssetFile('document', 'd.png', 'image/png', PNG)).toThrow('extension')
  })

  it('normalizes jpeg extension to jpg', () => {
    expect(validateAssetFile('qr', 'q.jpeg', 'image/jpeg', JPG)).toEqual({ ext: 'jpg' })
  })
})

describe('CHG3-010 key safety', () => {
  it('keys are server-generated, traversal-proof, collision-free', () => {
    const a = buildAssetKey(1012, 'letterhead', 'png')
    const b = buildAssetKey(1012, 'letterhead', 'png')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^projects\/1012\/assets\/letterhead\/[0-9a-f-]+\.png$/)
    expect(a).not.toContain('..')
  })

  it('ignores hostile filenames entirely', () => {
    const k = buildAssetKey(1, 'qr', 'png')
    const segments = k.split('/')
    expect(segments).toHaveLength(5)
    expect(segments[4]).not.toMatch(/\.\.|[\\/]/)
    expect(k).not.toContain('..')
  })
})

describe('CHG3-010 authorization', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('403 cross-project upload before any R2 write', async () => {
    await expect(uploadAsset(PNG, 'h.png', 'image/png', 1012, 'letterhead', 'u1', [1011]))
      .rejects.toMatchObject({ statusCode: 403 })
    expect(storageMocks.uploadToR2).not.toHaveBeenCalled()
  })

  it('404 unknown project before any R2 write', async () => {
    P.project.findUnique.mockResolvedValue(null)
    await expect(uploadAsset(PNG, 'h.png', 'image/png', 9999, 'letterhead', 'u1', null))
      .rejects.toMatchObject({ statusCode: 404 })
    expect(storageMocks.uploadToR2).not.toHaveBeenCalled()
  })

  it('403 asset read scoped to other project', async () => {
    P.fileAsset.findUnique.mockResolvedValue({ id: 5, projectId: 1012, storageKey: 'k' })
    await expect(getAssetDownloadUrl(5, [1011])).rejects.toMatchObject({ statusCode: 403 })
    expect(storageMocks.getSignedUrl).not.toHaveBeenCalled()
  })

  it('404 missing asset', async () => {
    P.fileAsset.findUnique.mockResolvedValue(null)
    await expect(getAssetDownloadUrl(999, null)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('list scoped to project with membership check', async () => {
    P.project.findUnique.mockResolvedValue({ id: 1011 })
    P.fileAsset.findMany.mockResolvedValue([])
    await listAssets(1011, [1011])
    expect(P.fileAsset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: 1011 } }),
    )
    await expect(listAssets(1012, [1011])).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('CHG3-010 orphan cleanup', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('compensating R2 delete when metadata write fails', async () => {
    P.project.findUnique.mockResolvedValue({ id: 1012 })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'k', url: 'u' })
    P.fileAsset.create.mockRejectedValue(new Error('db down'))
    await expect(uploadAsset(PNG, 'h.png', 'image/png', 1012, 'letterhead', 'u1', null))
      .rejects.toThrow('db down')
    const putKey = storageMocks.uploadToR2.mock.calls[0][0]
    expect(storageMocks.deleteFromR2).toHaveBeenCalledWith(putKey)
  })

  it('replace failure cleans the new object, keeps old metadata untouched', async () => {
    P.fileAsset.findUnique.mockResolvedValue({ id: 7, projectId: 1012, assetType: 'letterhead', storageKey: 'old-k', uploadedBy: 'u1' })
    P.project.findUnique.mockResolvedValue({ id: 1012 })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'new-k', url: 'u' })
    P.fileAsset.update.mockRejectedValue(new Error('db down'))
    await expect(replaceAsset(7, PNG, 'h.png', 'image/png', 'u1', null)).rejects.toThrow('db down')
    const putKey = storageMocks.uploadToR2.mock.calls[0][0]
    expect(storageMocks.deleteFromR2).toHaveBeenCalledWith(putKey)
    expect(storageMocks.deleteFromR2).not.toHaveBeenCalledWith('old-k')
  })

  it('successful replace deletes the old object', async () => {
    P.fileAsset.findUnique.mockResolvedValue({ id: 7, projectId: 1012, assetType: 'letterhead', storageKey: 'old-k', uploadedBy: 'u1' })
    P.project.findUnique.mockResolvedValue({ id: 1012 })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'new-k', url: 'u' })
    P.fileAsset.update.mockResolvedValue({ id: 7, storageKey: 'new-k' })
    const r = await replaceAsset(7, PNG, 'h.png', 'image/png', 'u1', null)
    expect(r.storageKey).toBe('new-k')
    expect(storageMocks.deleteFromR2).toHaveBeenCalledWith('old-k')
  })

  it('delete removes metadata then object', async () => {
    P.fileAsset.findUnique.mockResolvedValue({ id: 7, projectId: 1012, storageKey: 'k' })
    P.fileAsset.delete.mockResolvedValue({})
    await deleteAsset(7, null)
    expect(P.fileAsset.delete).toHaveBeenCalledWith({ where: { id: 7 } })
    expect(storageMocks.deleteFromR2).toHaveBeenCalledWith('k')
  })

  it('upload stores sha256 checksum', async () => {
    P.project.findUnique.mockResolvedValue({ id: 1012 })
    storageMocks.uploadToR2.mockResolvedValue({ key: 'k', url: 'u' })
    P.fileAsset.create.mockImplementation((a: { data: unknown }) => Promise.resolve({ id: 1, ...(a.data as object) }))
    const r = await uploadAsset(PNG, 'h.png', 'image/png', 1012, 'letterhead', 'u1', null)
    expect(r.checksum).toBe(crypto.createHash('sha256').update(PNG).digest('hex'))
  })
})
