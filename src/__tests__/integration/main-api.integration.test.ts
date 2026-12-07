/**
 * Main-process IPC API tests.
 *
 * Handlers are registered against a capturing ipcMain double and then invoked
 * with real payloads against a real SQLite database, so the channel contract
 * (names, argument shape, return value) is verified rather than mocked.
 */

import fs from 'fs'
import path from 'path'

const TEST_DATA_DIR = path.join(process.cwd(), '.test-main-api', String(Date.now()))
process.env.BARKAT_DB_PATH = path.join(TEST_DATA_DIR, 'barkat.test.db')
process.env.BARKAT_USER_DATA_PATH = TEST_DATA_DIR

const handlers = new Map<string, (...args: any[]) => any>()

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn().mockReturnValue(TEST_DATA_DIR),
    isPackaged: false,
    getVersion: jest.fn().mockReturnValue('1.1.0')
  },
  ipcMain: {
    handle: jest.fn((channel: string, handler: (...args: any[]) => any) => {
      ;(globalThis as any).__ipcHandlers.set(channel, handler)
    }),
    on: jest.fn(),
    removeHandler: jest.fn()
  },
  shell: { openPath: jest.fn(), showItemInFolder: jest.fn() },
  dialog: { showMessageBox: jest.fn().mockResolvedValue({ response: 1 }) },
  BrowserWindow: { getAllWindows: jest.fn(() => []) }
}))

;(globalThis as any).__ipcHandlers = handlers

import { dbService } from '../../main/db/database'
import { registerIpcHandlers } from '../../main/ipcHandlers'

const invoke = <T>(channel: string, ...args: unknown[]): T => {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`IPC channel not registered: ${channel}`)
  return handler({}, ...args) as T
}

const projectPayload = (name: string): Record<string, unknown> => ({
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
})

describe('Main Process API Integration Tests', () => {
  beforeAll(() => {
    if (!fs.existsSync(TEST_DATA_DIR)) {
      fs.mkdirSync(TEST_DATA_DIR, { recursive: true })
    }
    registerIpcHandlers()
  })

  afterAll(() => {
    dbService.close()
    if (fs.existsSync(TEST_DATA_DIR)) {
      fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true })
    }
  })

  describe('Channel registration', () => {
    test('registers the project, unit and payment channels', () => {
      expect(Array.from(handlers.keys())).toEqual(
        expect.arrayContaining([
          'get-projects',
          'get-project',
          'create-project',
          'update-project',
          'delete-project',
          'get-units-by-project',
          'create-unit',
          'create-payment'
        ])
      )
    })
  })

  describe('Project API', () => {
    test('creates, reads and lists a project', () => {
      const id = invoke<number>('create-project', projectPayload('IPC Project'))
      expect(id).toBeGreaterThan(0)

      const project = invoke<{ id: number; name: string }>('get-project', id)
      expect(project.name).toBe('IPC Project')

      const all = invoke<Array<{ id: number }>>('get-projects')
      expect(all.some((p) => p.id === id)).toBe(true)
    })

    test('updates an existing project', () => {
      const id = invoke<number>('create-project', projectPayload('Before Update'))

      expect(invoke<boolean>('update-project', id, { name: 'After Update' })).toBe(true)
      expect(invoke<{ name: string }>('get-project', id).name).toBe('After Update')
    })

    test('returns undefined for a missing project', () => {
      expect(invoke('get-project', 999999)).toBeUndefined()
    })

    test('deletes a project', () => {
      const id = invoke<number>('create-project', projectPayload('Delete Me'))

      expect(invoke<boolean>('delete-project', id)).toBe(true)
      expect(invoke('get-project', id)).toBeUndefined()
    })
  })

  describe('Unit API', () => {
    test('creates a unit under a project and lists it by project', () => {
      const projectId = invoke<number>('create-project', projectPayload('Unit IPC Project'))
      const unitId = invoke<number>('create-unit', {
        project_id: projectId,
        unit_number: 'IPC-1',
        sector_code: 'A',
        owner_name: 'Ravi Shah',
        area_sqft: 900,
        unit_type: 'Plot',
        status: 'Sold'
      })

      expect(unitId).toBeGreaterThan(0)
      const units = invoke<Array<{ id: number; unit_number: string }>>(
        'get-units-by-project',
        projectId
      )
      expect(units.map((u) => u.unit_number)).toEqual(['IPC-1'])
    })

    test('propagates a rejected unit payload to the caller', () => {
      expect(() =>
        invoke('create-unit', {
          project_id: 999999,
          unit_number: 'BAD-1',
          owner_name: 'Nobody',
          area_sqft: 10,
          unit_type: 'Plot',
          status: 'Sold'
        })
      ).toThrow()
    })
  })

  describe('Error handling', () => {
    test('unknown channel is not registered', () => {
      expect(() => invoke('channel-that-does-not-exist')).toThrow(
        'IPC channel not registered: channel-that-does-not-exist'
      )
    })
  })
})
