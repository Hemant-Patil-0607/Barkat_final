/**
 * End-to-end pipeline: project -> units -> rates -> billing -> PDF -> payment.
 *
 * Uses a real SQLite database in a temp directory. Earlier versions relied on
 * './test-data' and minimal payloads that violated NOT NULL / bank-detail
 * requirements, so billing always failed.
 */

import fs from 'fs'
import path from 'path'

const TEST_DATA_DIR = path.join(process.cwd(), '.test-pipeline', String(Date.now()))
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
import { maintenanceLetterService } from '../../main/services/MaintenanceLetterService'
import { maintenanceRateService } from '../../main/services/MaintenanceRateService'
import { paymentService } from '../../main/services/PaymentService'

const createProject = (name: string): number =>
  projectService.create({
    name,
    address: 'Sector 15, Ahmedabad',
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

const createUnit = (projectId: number, unitNumber: string, areaSqft: number): number =>
  unitService.create({
    project_id: projectId,
    unit_number: unitNumber,
    sector_code: 'B',
    owner_name: 'Jane Smith',
    area_sqft: areaSqft,
    unit_type: 'Bungalow',
    status: 'Sold',
    billing_address: 'Sector 15, Ahmedabad',
    resident_address: 'Sector 15, Ahmedabad'
  } as any)

describe('End-to-End Pipeline Integration', () => {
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

  test('Complete Pipeline: Project -> Units -> Rates -> Billing -> PDF -> Payment', async () => {
    const projectId = createProject('Green Valley Residency')
    expect(projectId).toBeGreaterThan(0)

    const unitId = createUnit(projectId, 'B-101', 1500)
    expect(unitId).toBeGreaterThan(0)

    const rateId = maintenanceRateService.create({
      project_id: projectId,
      financial_year: '2024-25',
      unit_type: 'Bungalow',
      rate_per_sqft: 2.5,
      billing_frequency: 'YEARLY'
    } as any)
    expect(rateId).toBeGreaterThan(0)

    const batchSuccess = maintenanceLetterService.createBatch(
      projectId,
      '2024-25',
      '2024-04-01',
      '2024-06-30',
      [unitId],
      []
    )
    expect(batchSuccess).toBe(true)

    const unitLetter = maintenanceLetterService
      .getAll()
      .find((letter) => letter.unit_id === unitId && letter.financial_year === '2024-25')
    expect(unitLetter).toBeDefined()
    // 1500 sqft * 2.5 = 3750 with no GST and no add-ons.
    expect(unitLetter?.final_amount).toBe(3750)

    const pdfPath = await maintenanceLetterService.generatePdf(unitLetter!.id!)
    expect(fs.existsSync(pdfPath)).toBe(true)
    expect(pdfPath).toContain('MaintenanceLetter_')

    const paymentId = paymentService.create({
      project_id: projectId,
      unit_id: unitId,
      letter_id: unitLetter!.id,
      payment_date: '2024-05-15',
      payment_amount: 3750,
      payment_mode: 'Transfer',
      financial_year: '2024-25',
      payment_status: 'Received'
    } as any)
    expect(paymentId).toBeGreaterThan(0)

    expect(maintenanceLetterService.getById(unitLetter!.id!)?.is_paid).toBeTruthy()
  })

  test('Error Scenario: missing rate prevents billing', () => {
    const projectId = createProject('Error Test')
    const unitId = createUnit(projectId, 'E-1', 500)

    expect(() =>
      maintenanceLetterService.createBatch(
        projectId,
        '2025-26',
        '2025-04-01',
        '2025-06-30',
        [unitId],
        []
      )
    ).toThrow()

    expect(
      maintenanceLetterService.getAll().filter((letter) => letter.unit_id === unitId)
    ).toHaveLength(0)
  })

  test('Error Scenario: units require a positive area', () => {
    const projectId = createProject('Zero Area Test')

    expect(() => createUnit(projectId, 'Z-0', 0)).toThrow(/area_sqft/)
    expect(() => unitService.create({ project_id: projectId, unit_number: 'Z-NULL' } as any)).toThrow(
      /area_sqft/
    )
    expect(unitService.getByProject(projectId)).toEqual([])
  })

  test('Rolls back the whole batch when one unit is invalid', () => {
    const projectId = createProject('Batch Rollback Test')
    const goodUnit = createUnit(projectId, 'R-1', 100)

    maintenanceRateService.create({
      project_id: projectId,
      financial_year: '2025-26',
      unit_type: 'Bungalow',
      rate_per_sqft: 2,
      billing_frequency: 'YEARLY'
    } as any)

    expect(() =>
      maintenanceLetterService.createBatch(
        projectId,
        '2025-26',
        '2025-04-01',
        '2025-06-30',
        [goodUnit, 999999],
        []
      )
    ).toThrow()

    expect(
      maintenanceLetterService.getAll().filter((letter) => letter.project_id === projectId)
    ).toHaveLength(0)
  })
})
