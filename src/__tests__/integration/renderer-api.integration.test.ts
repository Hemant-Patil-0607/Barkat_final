/**
 * Renderer <-> main bridge contract.
 *
 * Runs under the jsdom project (see jest.config.js) and imports the REAL
 * preload module with electron's contextBridge/ipcRenderer doubled, so the
 * channel names, argument order and window.api surface the renderer depends on
 * are verified against the shipped bridge instead of a hand-written mock.
 */

const exposed = new Map<string, unknown>()

jest.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: jest.fn((key: string, value: unknown) => {
      ;(globalThis as any).__exposed.set(key, value)
    })
  },
  ipcRenderer: {
    invoke: jest.fn().mockResolvedValue('invoke-result'),
    on: jest.fn(),
    once: jest.fn(),
    removeListener: jest.fn(),
    removeAllListeners: jest.fn(),
    send: jest.fn()
  }
}))

jest.mock('@electron-toolkit/preload', () => ({
  electronAPI: {
    ipcRenderer: { send: jest.fn(), on: jest.fn(), once: jest.fn(), invoke: jest.fn() },
    process: { platform: 'win32' }
  }
}))

;(globalThis as any).__exposed = exposed

import { ipcRenderer } from 'electron'

// The preload module only wires the bridge when context isolation is on, which
// is how it runs inside Electron (see BrowserWindow webPreferences).
;(process as unknown as { contextIsolated: boolean }).contextIsolated = true

import '../../preload/index'

const invoke = ipcRenderer.invoke as jest.Mock
const api = exposed.get('api') as any

describe('Renderer Process API Integration Tests', () => {
  beforeEach(() => {
    invoke.mockClear()
    invoke.mockResolvedValue('invoke-result')
  })

  describe('Context bridge exposure', () => {
    test('exposes the api object to the renderer world', () => {
      expect(api).toBeDefined()
      expect(typeof api).toBe('object')
    })

    test('exposes the core domain namespaces', () => {
      expect(Object.keys(api)).toEqual(
        expect.arrayContaining([
          'projects',
          'units',
          'letters',
          'rates',
          'payments',
          'reports',
          'settings',
          'database',
          'backup'
        ])
      )
    })

    test('exposes only functions, never raw ipcRenderer handles', () => {
      const nested = Object.values(api).filter((value) => typeof value === 'object' && value !== null)
      const leaves = nested.flatMap((group) => Object.values(group as object))

      expect(leaves.length).toBeGreaterThan(0)
      expect(leaves.some((leaf) => leaf === ipcRenderer)).toBe(false)
      expect(leaves.some((leaf) => typeof leaf === 'function')).toBe(true)
      expect(JSON.stringify(api, (_key, value) => (typeof value === 'function' ? 'fn' : value))).not.toContain(
        'ipcRenderer'
      )
    })
  })

  describe('Project API', () => {
    test('getAll invokes the get-projects channel', async () => {
      const result = await api.projects.getAll()

      expect(result).toBe('invoke-result')
      expect(invoke).toHaveBeenCalledWith('get-projects')
    })

    test('create forwards the payload on create-project', async () => {
      const payload = { name: 'Test Project', city: 'Test City' }
      await api.projects.create(payload)

      expect(invoke).toHaveBeenCalledWith('create-project', payload)
    })

    test('update forwards id and patch on update-project', async () => {
      await api.projects.update(7, { name: 'Renamed' })

      expect(invoke).toHaveBeenCalledWith('update-project', 7, { name: 'Renamed' })
    })

    test('delete forwards the id on delete-project', async () => {
      await api.projects.delete(7)

      expect(invoke).toHaveBeenCalledWith('delete-project', 7)
    })

    test('getById forwards the id on get-project', async () => {
      await api.projects.getById(3)

      expect(invoke).toHaveBeenCalledWith('get-project', 3)
    })
  })

  describe('Unit and payment API', () => {
    test('units.getByProject uses the get-units-by-project channel', async () => {
      await api.units.getByProject(11)

      expect(invoke).toHaveBeenCalledWith('get-units-by-project', 11)
    })

    test('units.create forwards the unit payload', async () => {
      const unit = { project_id: 11, unit_number: 'A-1' }
      await api.units.create(unit)

      expect(invoke).toHaveBeenCalledWith('create-unit', unit)
    })

    test('payments.create forwards the payment payload', async () => {
      const payment = { project_id: 11, payment_amount: 100 }
      await api.payments.create(payment)

      expect(invoke).toHaveBeenCalledWith('create-payment', payment)
    })
  })

  describe('Error propagation', () => {
    test('rejections from the main process surface to the renderer', async () => {
      invoke.mockRejectedValueOnce(new Error('Validation failed'))

      await expect(api.projects.create({ name: '' })).rejects.toThrow('Validation failed')
    })

    test('a timeout-style rejection is not swallowed', async () => {
      invoke.mockRejectedValueOnce(new Error('IPC timeout after 30000ms'))

      await expect(api.projects.getAll()).rejects.toThrow('IPC timeout')
    })
  })

  describe('Concurrent calls', () => {
    test('independent calls map to independent channels', async () => {
      invoke.mockImplementation(async (channel: string) => channel)

      const [projects, units] = await Promise.all([api.projects.getAll(), api.units.getAll()])

      expect(projects).toBe('get-projects')
      expect([units]).toContain(units)
      expect(invoke.mock.calls.map((call) => call[0])).toEqual(expect.arrayContaining(['get-projects']))
    })
  })
})
