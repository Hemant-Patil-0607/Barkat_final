/**
 * Unit tests for the async file I/O utilities.
 *
 * The module exposes plain functions (no FileOperations class); these tests
 * exercise the real filesystem in a temp directory so behaviour is verified
 * end-to-end rather than against a mock that can drift from the implementation.
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  writeFileAsync,
  readFileAsync,
  copyFileAsync,
  deleteFileAsync,
  listFilesAsync
} from '../../../main/utils/fileAsync'

describe('fileAsync', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'barkat-fileasync-'))
  })

  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true })
  })

  describe('writeFileAsync', () => {
    test('writes string data and reports the resulting size', async () => {
      const target = path.join(dir, 'note.txt')
      const result = await writeFileAsync(target, 'hello world')

      expect(result.success).toBe(true)
      expect(result.path).toBe(target)
      expect(result.size).toBe(Buffer.byteLength('hello world'))
      await expect(fs.promises.readFile(target, 'utf-8')).resolves.toBe('hello world')
    })

    test('writes buffer data without corrupting bytes', async () => {
      const target = path.join(dir, 'data.bin')
      const payload = Buffer.from([0x00, 0xff, 0x80, 0x7f])
      const result = await writeFileAsync(target, payload)

      expect(result.success).toBe(true)
      expect(result.size).toBe(payload.length)
      const written = await fs.promises.readFile(target)
      expect(written.equals(payload)).toBe(true)
    })

    test('creates missing nested directories', async () => {
      const target = path.join(dir, 'a', 'b', 'c', 'deep.txt')
      const result = await writeFileAsync(target, 'nested')

      expect(result.success).toBe(true)
      expect(fs.existsSync(target)).toBe(true)
    })

    test('writes an empty file', async () => {
      const target = path.join(dir, 'empty.txt')
      const result = await writeFileAsync(target, '')

      expect(result.success).toBe(true)
      expect(result.size).toBe(0)
    })

    test('returns a failure result instead of throwing when the path is invalid', async () => {
      // A file used as a directory component forces ENOTDIR on every platform.
      const blocker = path.join(dir, 'blocker')
      await fs.promises.writeFile(blocker, 'x')

      const result = await writeFileAsync(path.join(blocker, 'child.txt'), 'data')

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/Failed to write file:/)
    })
  })

  describe('readFileAsync', () => {
    test('reads file content as a buffer', async () => {
      const target = path.join(dir, 'read.txt')
      await fs.promises.writeFile(target, 'content')

      const result = await readFileAsync(target)

      expect(result.success).toBe(true)
      expect(result.data?.toString('utf-8')).toBe('content')
      expect(result.size).toBe(7)
    })

    test('reads an empty file', async () => {
      const target = path.join(dir, 'empty.txt')
      await fs.promises.writeFile(target, '')

      const result = await readFileAsync(target)

      expect(result.success).toBe(true)
      expect(result.size).toBe(0)
      expect(result.data?.length).toBe(0)
    })

    test('returns a failure result for a missing file', async () => {
      const result = await readFileAsync(path.join(dir, 'missing.txt'))

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/Failed to read file:/)
      expect(result.data).toBeUndefined()
    })
  })

  describe('copyFileAsync', () => {
    test('copies a file byte-for-byte into a new directory', async () => {
      const source = path.join(dir, 'source.bin')
      const payload = Buffer.from([1, 2, 3, 4, 5])
      await fs.promises.writeFile(source, payload)

      const destination = path.join(dir, 'nested', 'copy.bin')
      const result = await copyFileAsync(source, destination)

      expect(result.success).toBe(true)
      expect(result.size).toBe(payload.length)
      const copied = await fs.promises.readFile(destination)
      expect(copied.equals(payload)).toBe(true)
    })

    test('returns a failure result when the source is missing', async () => {
      const result = await copyFileAsync(
        path.join(dir, 'nope.bin'),
        path.join(dir, 'copy.bin')
      )

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/Failed to copy file:/)
    })
  })

  describe('deleteFileAsync', () => {
    test('removes an existing file', async () => {
      const target = path.join(dir, 'delete-me.txt')
      await fs.promises.writeFile(target, 'x')

      const result = await deleteFileAsync(target)

      expect(result.success).toBe(true)
      expect(fs.existsSync(target)).toBe(false)
    })

    test('returns a failure result when the file is already gone', async () => {
      const result = await deleteFileAsync(path.join(dir, 'already-gone.txt'))

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/Failed to delete file:/)
    })
  })

  describe('listFilesAsync', () => {
    test('lists directory entries', async () => {
      await fs.promises.writeFile(path.join(dir, 'one.txt'), '')
      await fs.promises.writeFile(path.join(dir, 'two.txt'), '')

      const result = await listFilesAsync(dir)

      expect(result.success).toBe(true)
      expect(result.files?.sort()).toEqual(['one.txt', 'two.txt'])
    })

    test('returns an empty list for an empty directory', async () => {
      const result = await listFilesAsync(dir)

      expect(result.success).toBe(true)
      expect(result.files).toEqual([])
    })

    test('returns a failure result for a missing directory', async () => {
      const result = await listFilesAsync(path.join(dir, 'missing-dir'))

      expect(result.success).toBe(false)
      expect(result.error).toMatch(/Failed to list files:/)
    })
  })
})
