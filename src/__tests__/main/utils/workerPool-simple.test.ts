/**
 * Core WorkerPool behaviour: queue construction, priority ordering, status
 * reporting and cancellation. Uses the real WorkerPool with worker_threads
 * replaced by an EventEmitter double so tasks can be completed deterministically.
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

const workerThreads = jest.requireMock('worker_threads') as { FakeWorker: any }

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const makeTask = (id: string, overrides: Partial<WorkerTask> = {}): WorkerTask => ({
  id,
  type: 'import',
  data: {},
  ...overrides
})

describe('WorkerPool - Core Functionality', () => {
  let pool: WorkerPool

  beforeEach(() => {
    workerThreads.FakeWorker.instances.length = 0
    pool = new WorkerPool()
  })

  test('creates independent pool instances', () => {
    expect(pool).toBeInstanceOf(WorkerPool)
    expect(new WorkerPool()).not.toBe(pool)
  })

  test('enqueue returns the task id it was given', async () => {
    const id = await pool.enqueue(makeTask('test-task'))
    expect(id).toBe('test-task')
  })

  test('starts tasks immediately up to the concurrency limit', async () => {
    await pool.enqueue(makeTask('first'))
    await pool.enqueue(makeTask('second'))
    await flush()

    expect(pool.getStatus('first')).toBe('active')
    expect(pool.getStatus('second')).toBe('active')
    expect(workerThreads.FakeWorker.instances).toHaveLength(2)
  })

  test('queues tasks beyond the concurrency limit', async () => {
    await pool.enqueue(makeTask('first'))
    await pool.enqueue(makeTask('second'))
    await pool.enqueue(makeTask('third'))
    await flush()

    expect(pool.getStatus('third')).toBe('queued')
    expect(workerThreads.FakeWorker.instances).toHaveLength(2)
  })

  test('orders the queue by ascending priority (0 = highest)', async () => {
    await pool.enqueue(makeTask('low', { priority: 100 }))
    await pool.enqueue(makeTask('high', { priority: 0 }))
    await flush()

    // Both fit within the concurrency limit, so both start.
    expect(pool.getStatus('high')).toBe('active')
    expect(pool.getStatus('low')).toBe('active')

    // Higher priority queued tasks jump ahead of lower priority ones.
    await pool.enqueue(makeTask('queued-low', { priority: 100 }))
    await pool.enqueue(makeTask('queued-high', { priority: 1 }))
    await flush()

    expect((pool as any).taskQueue.map((t: WorkerTask) => t.id)).toEqual([
      'queued-high',
      'queued-low'
    ])
  })

  test('defaults missing priority to 100', async () => {
    await pool.enqueue(makeTask('first'))
    await pool.enqueue(makeTask('second'))
    await pool.enqueue(makeTask('no-priority'))
    await pool.enqueue(makeTask('high', { priority: 5 }))
    await flush()

    expect((pool as any).taskQueue.map((t: WorkerTask) => t.id)).toEqual(['high', 'no-priority'])
  })

  test('reports unknown for tasks that were never enqueued', () => {
    expect(pool.getStatus('never-enqueued')).toBe('unknown')
  })

  test('promotes a queued task once a slot frees up', async () => {
    await pool.enqueue(makeTask('a'))
    await pool.enqueue(makeTask('b'))
    await pool.enqueue(makeTask('c'))
    await flush()

    expect(pool.getStatus('c')).toBe('queued')

    workerThreads.FakeWorker.instances[0].emit('message', { success: true, result: 'ok' })
    await flush()

    expect(pool.getStatus('a')).toBe('complete')
    expect(pool.getStatus('c')).toBe('active')
  })

  test('cancels a queued task without touching a worker', async () => {
    await pool.enqueue(makeTask('a'))
    await pool.enqueue(makeTask('b'))
    await pool.enqueue(makeTask('c'))
    await flush()

    pool.cancel('c')

    expect(pool.getStatus('c')).toBe('cancel')
    expect(workerThreads.FakeWorker.instances[0].terminate).not.toHaveBeenCalled()
  })

  test('cancels an active task by terminating its worker', async () => {
    await pool.enqueue(makeTask('active'))
    await flush()

    const worker = workerThreads.FakeWorker.instances[0]
    pool.cancel('active')

    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(pool.getStatus('active')).toBe('cancel')
  })

  test('cancelling an unknown task does not throw', () => {
    expect(() => pool.cancel('non-existent')).not.toThrow()
  })

  test('registers progress and result callbacks without throwing', () => {
    const onProgress = jest.fn()
    const onResult = jest.fn()

    expect(() => pool.onProgress('task', onProgress)).not.toThrow()
    expect(() => pool.onResult('task', onResult)).not.toThrow()
  })

  test('accepts and clears the main window used for progress relay', () => {
    const window = { webContents: { send: jest.fn() }, isDestroyed: jest.fn(() => false) }

    expect(() => pool.setMainWindow(window as any)).not.toThrow()
    expect(() => pool.setMainWindow(null as any)).not.toThrow()
  })
})
