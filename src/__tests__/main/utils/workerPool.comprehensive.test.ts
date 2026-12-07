/**
 * WorkerPool branch coverage: queue ordering under load, cancellation
 * semantics, callback lifecycle and defensive IPC behaviour.
 */

jest.mock('worker_threads', () => {
  const { EventEmitter } = require('events')
  class FakeWorker extends EventEmitter {
    static instances: any[] = []
    workerPath: string
    constructor(workerPath: string) {
      super()
      this.workerPath = workerPath
      FakeWorker.instances.push(this)
    }
    postMessage = jest.fn()
    terminate = jest.fn(async () => 0)
  }
  return { Worker: FakeWorker, FakeWorker }
})

import { WorkerPool, WorkerTask } from '../../../main/utils/workerPool'

const { FakeWorker } = jest.requireMock('worker_threads') as { FakeWorker: any }

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const task = (id: string, extra: Partial<WorkerTask> = {}): WorkerTask => ({
  id,
  type: 'import',
  data: {},
  ...extra
})

/** Fill the two concurrency slots so later tasks are forced to queue. */
const saturate = async (pool: WorkerPool): Promise<void> => {
  await pool.enqueue(task('slot-1'))
  await pool.enqueue(task('slot-2'))
  await flush()
}

describe('WorkerPool - Comprehensive Test Suite', () => {
  let pool: WorkerPool

  beforeEach(() => {
    FakeWorker.instances.length = 0
    pool = new WorkerPool()
  })

  describe('Queue ordering', () => {
    test('returns unknown for tasks that were never enqueued', () => {
      expect(pool.getStatus('missing')).toBe('unknown')
    })

    test('sorts the pending queue by priority, then keeps insertion order', async () => {
      await saturate(pool)
      await pool.enqueue(task('p100-a', { priority: 100 }))
      await pool.enqueue(task('p0', { priority: 0 }))
      await pool.enqueue(task('p50', { priority: 50 }))
      await pool.enqueue(task('p100-b', { priority: 100 }))
      await flush()

      expect((pool as any).taskQueue.map((t: WorkerTask) => t.id)).toEqual([
        'p0',
        'p50',
        'p100-a',
        'p100-b'
      ])
      expect(pool.getStatus('p0')).toBe('queued')
    })

    test('treats an undefined priority as 100', async () => {
      await saturate(pool)
      await pool.enqueue(task('defaulted'))
      await pool.enqueue(task('explicit-high', { priority: 10 }))
      await flush()

      expect((pool as any).taskQueue.map((t: WorkerTask) => t.id)).toEqual([
        'explicit-high',
        'defaulted'
      ])
    })

    test('accepts empty data, large data and unusual ids', async () => {
      await pool.enqueue(task('empty-data', { data: {} }))
      await pool.enqueue(task('large-data', { data: { payload: 'x'.repeat(50000) } }))
      await pool.enqueue(task('special-!@#$%^&*()_+', { data: { 'ключ': 'значение' } }))
      await flush()

      expect(pool.getStatus('empty-data')).toBe('active')
      expect(pool.getStatus('large-data')).toBe('active')
      expect(pool.getStatus('special-!@#$%^&*()_+')).toBe('queued')
    })
  })

  describe('Cancellation', () => {
    test('removes a queued task and emits a cancel event', async () => {
      const onProgress = jest.fn()
      await saturate(pool)
      await pool.enqueue(task('queued-cancel', { priority: 5 }))
      pool.onProgress('queued-cancel', onProgress)

      pool.cancel('queued-cancel')

      expect(pool.getStatus('queued-cancel')).toBe('cancel')
      expect((pool as any).taskQueue).toHaveLength(0)
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: 'queued-cancel', type: 'cancel' })
      )
    })

    test('terminates an active worker and clears its callbacks', async () => {
      const onResult = jest.fn()
      await pool.enqueue(task('active-cancel'))
      pool.onResult('active-cancel', onResult)
      await flush()

      const worker = FakeWorker.instances[0]
      pool.cancel('active-cancel')

      expect(worker.terminate).toHaveBeenCalledTimes(1)
      expect((pool as any).resultCallbacks.has('active-cancel')).toBe(false)
      expect(pool.getStatus('active-cancel')).toBe('cancel')

      worker.emit('message', { success: true, result: 'late' })
      await flush()

      expect(onResult).not.toHaveBeenCalled()
      expect(pool.getStatus('active-cancel')).toBe('cancel')
    })

    test('is a no-op for unknown task ids', () => {
      expect(() => pool.cancel('ghost-task')).not.toThrow()
      expect(pool.getStatus('ghost-task')).toBe('unknown')
    })

    test('cancelling a queued task does not free a concurrency slot', async () => {
      await saturate(pool)
      await pool.enqueue(task('cancelled-queued'))
      pool.cancel('cancelled-queued')

      expect(FakeWorker.instances).toHaveLength(2)
      expect(pool.getStatus('slot-1')).toBe('active')
      expect(pool.getStatus('slot-2')).toBe('active')
    })
  })

  describe('Progress and result lifecycle', () => {
    test('supports two progress callbacks for different tasks simultaneously', async () => {
      const first = jest.fn()
      const second = jest.fn()
      pool.onProgress('multi-a', first)
      pool.onProgress('multi-b', second)

      await pool.enqueue(task('multi-a'))
      await pool.enqueue(task('multi-b'))
      await flush()

      FakeWorker.instances[0].emit('message', { type: 'progress', current: 1, total: 3 })
      FakeWorker.instances[1].emit('message', { type: 'progress', current: 2, total: 3 })

      expect(first).toHaveBeenCalledTimes(2) // start + progress
      expect(second).toHaveBeenCalledTimes(2)
      expect(first.mock.calls[1][0]).toMatchObject({ taskId: 'multi-a', current: 1 })
      expect(second.mock.calls[1][0]).toMatchObject({ taskId: 'multi-b', current: 2 })
    })

    test('keeps a throwing main window from stalling task completion', async () => {
      const onResult = jest.fn()
      const window = {
        webContents: {
          send: jest.fn(() => {
            throw new Error('renderer gone')
          })
        },
        isDestroyed: jest.fn(() => false)
      }
      pool.setMainWindow(window as any)
      pool.onResult('throwing-window', onResult)

      await pool.enqueue(task('throwing-window'))
      await flush()

      expect(() => FakeWorker.instances[0].emit('message', { success: true, result: 'ok' })).not.toThrow()
      await flush()

      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ success: true }))
      expect(pool.getStatus('throwing-window')).toBe('complete')
      expect((pool as any).activeJobs.has('throwing-window')).toBe(false)
    })

    test('cleans finished state for each completed task', async () => {
      await pool.enqueue(task('clean-a'))
      await pool.enqueue(task('clean-b'))
      await flush()

      FakeWorker.instances[0].emit('message', { success: true, result: 1 })
      FakeWorker.instances[1].emit('message', { success: false, error: { code: 'X', message: 'y' } })
      await flush()

      expect((pool as any).activeJobs.size).toBe(0)
      expect((pool as any).resultCallbacks.size).toBe(0)
      expect(pool.getStatus('clean-a')).toBe('complete')
      expect(pool.getStatus('clean-b')).toBe('error')
    })

    test('drains the queue when tasks complete', async () => {
      await saturate(pool)
      await pool.enqueue(task('third', { priority: 0 }))
      await pool.enqueue(task('fourth'))
      await flush()

      FakeWorker.instances[0].emit('message', { success: true, result: 'done' })
      await flush()
      expect(pool.getStatus('third')).toBe('active')

      FakeWorker.instances[1].emit('message', { success: true, result: 'done' })
      await flush()
      expect(pool.getStatus('fourth')).toBe('active')
    })
  })

  describe('Main window integration', () => {
    test('tolerates a null main window', async () => {
      pool.setMainWindow(null as any)
      await pool.enqueue(task('no-window'))
      await flush()

      expect(() => FakeWorker.instances[0].emit('message', { success: true })).not.toThrow()
    })
  })
})
