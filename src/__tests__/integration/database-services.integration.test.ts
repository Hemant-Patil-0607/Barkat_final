/**
 * Cross-service integration tests over a real SQLite database.
 *
 * The previous version stubbed better-sqlite3 with an object that had no
 * transaction/function/pragma methods, so the suite never executed. These tests
 * seed real projects/units/payments and assert the persisted results.
 */

import fs from 'fs'
import path from 'path'

const TEST_DATA_DIR = path.join(process.cwd(), '.test-db-services', String(Date.now()))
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

import { dbService } from '../../main/db/database'
import { projectService } from '../../main/services/ProjectService'
import { unitService } from '../../main/services/UnitService'
import { paymentService } from '../../main/services/PaymentService'

const createProject = (name: string): number =>
  projectService.create({
    name,
    city: 'Ahmedabad',
    status: 'Active',
    template_type: 'standard',
    import_profile_key: 'standard_normalized',
    account_name: 'Barkat Welfare Fund',
    bank_name: 'Test Bank',
    account_no: '123456789012',
    ifsc_code: 'TEST0001234',
    branch: 'Main Branch'
  } as any)

const createUnit = (projectId: number, unitNumber: string): number =>
  unitService.create({
    project_id: projectId,
    unit_number: unitNumber,
    sector_code: 'A',
    owner_name: 'Ravi Shah',
    area_sqft: 1200,
    unit_type: 'Bungalow',
    status: 'Sold',
    billing_address: '123 Billing Street',
    resident_address: '123 Billing Street'
  } as any)

describe('Database Services Integration Tests', () => {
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

  describe('Service interdependency', () => {
    test('persists a project -> unit -> payment chain', () => {
      const projectId = createProject('Chain Project')
      const unitId = createUnit(projectId, 'CHAIN-1')

      const paymentId = paymentService.create({
        project_id: projectId,
        unit_id: unitId,
        payment_date: '2025-05-01',
        payment_amount: 1500,
        payment_mode: 'UPI',
        financial_year: '2025-26',
        payment_status: 'Received'
      } as any)

      expect(paymentId).toBeGreaterThan(0)
      expect(projectService.getById(projectId)?.name).toBe('Chain Project')
      expect(unitService.getByProject(projectId).map((u) => u.unit_number)).toEqual(['CHAIN-1'])
      expect(paymentService.getByProject(projectId).map((p) => p.id)).toContain(paymentId)
    })

    test('deleting a project cascades to its units and payments', () => {
      const projectId = createProject('Cascade Project')
      const unitId = createUnit(projectId, 'CASCADE-1')

      paymentService.create({
        project_id: projectId,
        unit_id: unitId,
        payment_date: '2025-05-02',
        payment_amount: 500,
        payment_mode: 'Cheque',
        financial_year: '2025-26',
        payment_status: 'Received'
      } as any)

      expect(projectService.delete(projectId)).toBe(true)
      expect(unitService.getByProject(projectId)).toEqual([])
      expect(paymentService.getByProject(projectId)).toEqual([])
    })

    test('rejects a unit that references a missing project', () => {
      expect(() => createUnit(999999, 'GHOST-1')).toThrow()
    })
  })

  describe('Bulk operations', () => {
    test('bulk creates units and bulk deletes them', () => {
      const projectId = createProject('Bulk Units Project')
      const created = unitService.bulkCreate([
        {
          project_id: projectId,
          unit_number: 'BULK-1',
          owner_name: 'Owner One',
          area_sqft: 100,
          unit_type: 'Plot',
          status: 'Sold'
        },
        {
          project_id: projectId,
          unit_number: 'BULK-2',
          owner_name: 'Owner Two',
          area_sqft: 200,
          unit_type: 'Plot',
          status: 'Sold'
        }
      ] as any)
      expect(created).toBe(true)

      const units = unitService.getByProject(projectId)
      expect(units.map((u) => u.unit_number).sort()).toEqual(['BULK-1', 'BULK-2'])

      expect(unitService.bulkDelete(units.map((u) => u.id!) as number[])).toBe(true)
      expect(unitService.getByProject(projectId)).toEqual([])
    })

    test('bulk creates payments and reports created/failed counts', () => {
      const projectId = createProject('Bulk Payments Project')
      const unitId = createUnit(projectId, 'BULKPAY-1')

      const result = paymentService.createBulk([
        {
          project_id: projectId,
          unit_id: unitId,
          payment_date: '2025-06-01',
          payment_amount: 100,
          payment_mode: 'Cash',
          financial_year: '2025-26',
          payment_status: 'Received'
        },
        {
          project_id: projectId,
          unit_id: unitId,
          payment_date: '2025-06-02',
          payment_amount: 200,
          payment_mode: 'Cash',
          financial_year: '2025-26',
          payment_status: 'Received'
        }
      ] as any)

      expect(result.successful).toBe(2)
      expect(result.failed).toBe(0)
      expect(paymentService.getByProject(projectId)).toHaveLength(2)
    })
  })

  describe('Data consistency', () => {
    test('aggregates payments per project through the database', () => {
      const projectId = createProject('Aggregate Project')
      const unitId = createUnit(projectId, 'AGG-1')

      for (const amount of [100, 250, 650]) {
        paymentService.create({
          project_id: projectId,
          unit_id: unitId,
          payment_date: '2025-06-01',
          payment_amount: amount,
          payment_mode: 'Cash',
          financial_year: '2025-26',
          payment_status: 'Received'
        } as any)
      }

      const total = dbService.get<{ total: number }>(
        'SELECT SUM(payment_amount) as total FROM payments WHERE project_id = ?',
        [projectId]
      )?.total

      expect(total).toBe(1000)
    })

    test('concurrent writes remain individually addressable', async () => {
      const projectId = createProject('Concurrent Project')

      const ids = await Promise.all(
        Array.from({ length: 5 }, (_value, index) =>
          Promise.resolve(createUnit(projectId, `CONC-${index}`))
        )
      )

      expect(new Set(ids).size).toBe(5)
      expect(unitService.getByProject(projectId)).toHaveLength(5)
    })
  })

  describe('Error handling', () => {
    test('does not surface a non-existent unit', () => {
      expect(unitService.getAll().some((unit) => unit.id === 999999)).toBe(false)
      expect(dbService.get('SELECT id FROM units WHERE id = ?', [999999])).toBeUndefined()
    })

    test('reports a non-existent project as undefined', () => {
      expect(projectService.getById(999999)).toBeUndefined()
    })

    test('deleting an unknown project returns false', () => {
      expect(projectService.delete(999999)).toBe(false)
    })
  })
})
