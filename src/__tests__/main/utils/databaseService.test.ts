/**
 * DatabaseService tests against a real SQLite engine.
 *
 * The service previously had a hand-written better-sqlite3 double that drifted
 * from the driver (no transaction/function/pragma support), so every test
 * failed before any assertion ran. Exercising a real temp database verifies the
 * schema bootstrap, query helpers and transaction semantics for real.
 */

import fs from 'fs'
import path from 'path'

const TEST_DATA_DIR = path.join(process.cwd(), '.test-dbservice', String(Date.now()))
process.env.BARKAT_DB_PATH = path.join(TEST_DATA_DIR, 'barkat.test.db')
process.env.BARKAT_USER_DATA_PATH = TEST_DATA_DIR

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn().mockReturnValue(TEST_DATA_DIR),
    isPackaged: false,
    getVersion: jest.fn().mockReturnValue('1.1.0')
  },
  ipcMain: { handle: jest.fn(), on: jest.fn() },
  shell: { openPath: jest.fn(), showItemInFolder: jest.fn() },
  dialog: { showMessageBox: jest.fn().mockResolvedValue({ response: 1 }) },
  BrowserWindow: { getAllWindows: jest.fn(() => []) }
}))

import { DatabaseService, dbService } from '../../../main/db/database'

interface TableRow {
  name: string
}

describe('DatabaseService', () => {
  beforeAll(() => {
    if (!fs.existsSync(TEST_DATA_DIR)) {
      fs.mkdirSync(TEST_DATA_DIR, { recursive: true })
    }
  })

  afterAll(() => {
    dbService.close()
    if (fs.existsSync(TEST_DATA_DIR)) {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true })
    }
  })

  describe('Connection', () => {
    test('opens the database at the configured path', () => {
      expect(dbService.isOpen()).toBe(true)
      expect(dbService.getDbPath()).toBe(process.env.BARKAT_DB_PATH)
      expect(fs.existsSync(dbService.getDbPath())).toBe(true)
    })

    test('creates the core schema on first run', () => {
      const tables = dbService
        .query<TableRow>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name)

      expect(tables).toEqual(
        expect.arrayContaining(['projects', 'units', 'payments', 'maintenance_letters', 'receipts'])
      )
    })

    test('enables WAL journaling and foreign keys', () => {
      expect(dbService.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode).toBe('wal')
      expect(dbService.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys).toBe(1)
    })

    test('reports closed state and can reopen the same file', () => {
      const probe = new DatabaseService()
      probe.close()
      expect(probe.isOpen()).toBe(false)

      probe.reopenConnection()
      expect(probe.isOpen()).toBe(true)
      probe.close()
    })
  })

  describe('Query helpers', () => {
    test('run/get/query round-trip a project row', () => {
      dbService.run(
        'INSERT INTO projects (name, city, status, account_name, bank_name, account_no, ifsc_code, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['Query Helper Project', 'Ahmedabad', 'Active', 'Barkat', 'Bank', '123', 'TEST0001', 'Main']
      )

      const row = dbService.get<{ id: number; name: string }>(
        'SELECT id, name FROM projects WHERE name = ?',
        ['Query Helper Project']
      )
      expect(row?.name).toBe('Query Helper Project')

      const rows = dbService.query<{ name: string }>(
        'SELECT name FROM projects WHERE status = ?',
        ['Active']
      )
      expect(rows.map((r) => r.name)).toContain('Query Helper Project')

      dbService.run('DELETE FROM projects WHERE name = ?', ['Query Helper Project'])
    })

    test('get returns undefined when no row matches', () => {
      expect(dbService.get('SELECT * FROM projects WHERE id = ?', [-1])).toBeUndefined()
    })

    test('query returns an empty array when nothing matches', () => {
      expect(dbService.query('SELECT * FROM projects WHERE id = ?', [-1])).toEqual([])
    })

    test('rejects invalid SQL', () => {
      expect(() => dbService.query('SELECT * FROM table_that_does_not_exist')).toThrow()
    })
  })

  describe('Transactions', () => {
    test('commits a successful transaction', () => {
      const id = dbService.transaction(() => {
        return dbService.run(
          'INSERT INTO projects (name, city, status, account_name, bank_name, account_no, ifsc_code, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          ['Committed Project', 'Surat', 'Active', 'Barkat', 'Bank', '456', 'TEST0002', 'Branch']
        ).lastInsertRowid as number
      })

      expect(
        dbService.get<{ id: number }>('SELECT id FROM projects WHERE id = ?', [id])?.id
      ).toBe(id)
      dbService.run('DELETE FROM projects WHERE id = ?', [id])
    })

    test('rolls back and rethrows when the transaction body fails', () => {
      expect(() =>
        dbService.transaction(() => {
          dbService.run(
            'INSERT INTO projects (name, city, status, account_name, bank_name, account_no, ifsc_code, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            ['Rolled Back Project', 'Surat', 'Active', 'Barkat', 'Bank', '789', 'TEST0003', 'Branch']
          )
          throw new Error('abort transaction')
        })
      ).toThrow('abort transaction')

      expect(
        dbService.get('SELECT id FROM projects WHERE name = ?', ['Rolled Back Project'])
      ).toBeUndefined()
    })
  })

  describe('Maintenance helpers', () => {
    test('cleanupOrphanData does not remove valid rows', () => {
      const projectId = dbService.run(
        'INSERT INTO projects (name, city, status, account_name, bank_name, account_no, ifsc_code, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['Orphan Probe Project', 'Ahmedabad', 'Active', 'Barkat', 'Bank', '999', 'TEST0004', 'Main']
      ).lastInsertRowid as number

      dbService.run(
        'INSERT INTO units (project_id, unit_number, owner_name, area_sqft, unit_type, status) VALUES (?, ?, ?, ?, ?, ?)',
        [projectId, 'ORPHAN-1', 'Owner', 100, 'Plot', 'Sold']
      )

      dbService.cleanupOrphanData()

      expect(
        dbService.get<{ count: number }>('SELECT COUNT(*) as count FROM units WHERE project_id = ?', [
          projectId
        ])?.count
      ).toBe(1)

      dbService.run('DELETE FROM projects WHERE id = ?', [projectId])
    })

    test('fixBrokenForeignKeys leaves a clean database untouched', () => {
      const before = dbService.get<{ count: number }>('SELECT COUNT(*) as count FROM projects')?.count

      dbService.fixBrokenForeignKeys()

      expect(
        dbService.get<{ count: number }>('SELECT COUNT(*) as count FROM projects')?.count
      ).toBe(before)
    })
  })
})
