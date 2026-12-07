/**
 * WorkerPool execution-path tests: worker type mapping, IPC progress relay,
 * result delivery and failure handling.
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

const task = (id: string, type: string, extra: Partial<WorkerTask> = {}): WorkerTask => ({
  id,
  type,
  data: { value: 1 },
  ...extra
})

const latest = (): any => FakeWorker.instances[FakeWorker.instances.length - 1]

describe('WorkerPool', () => {
  let pool: WorkerPool

  beforeEach(() => {
    FakeWorker.instances.length = 0
    pool = new WorkerPool()
  })

  describe('Worker selection', () => {
    test.each([
      ['import', 'import.worker.js'],
      ['billing', 'billing.worker.js'],
      ['batch-pdf', 'pdf.worker.js'],
      ['report-export', 'report-export.worker.js'],
      ['custom-task', 'custom-task.worker.js']
    ])('maps task type %s to %s', async (type, expectedFile) => {
      await pool.enqueue(task(`t-${type}`, type))
      await flush()

      expect(latest().workerPath.replace(/\\/g, '/')).toContain(expectedFile)
    })

    test('sends the task payload to the worker', async () => {
      const payload = task('payload-task', 'import', { data: { rows: [1, 2] }, priority: 5 })
      await pool.enqueue(payload)
      await flush()

      expect(latest().postMessage).toHaveBeenCalledWith({ task: payload })
    })
  })

  describe('Progress events', () => {
    test('emits a start event and relays worker progress to callbacks', async () => {
      const onProgress = jest.fn()
      pool.onProgress('progress-task', onProgress)
      await pool.enqueue(task('progress-task', 'import'))
      await flush()

      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: 'progress-task', type: 'start' })
      )

      latest().emit('message', { type: 'progress', current: 2, total: 10 })
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: 'progress-task', type: 'progress', current: 2, total: 10 })
      )
    })

    test('relays progress to a live main window', async () => {
      const window = { webContents: { send: jest.fn() }, isDestroyed: jest.fn(() => false) }
      pool.setMainWindow(window as any)
      await pool.enqueue(task('ipc-task', 'import'))
      await flush()

      latest().emit('message', { type: 'progress', current: 1, total: 4 })

      expect(window.webContents.send).toHaveBeenCalledWith(
        'worker-progress',
        expect.objectContaining({ taskId: 'ipc-task', type: 'progress', current: 1 })
      )
    })

    test('skips IPC when the main window is destroyed', async () => {
      const window = { webContents: { send: jest.fn() }, isDestroyed: jest.fn(() => true) }
      pool.setMainWindow(window as any)
      await pool.enqueue(task('dead-window', 'import'))
      await flush()

      latest().emit('message', { type: 'progress', current: 1, total: 4 })

      expect(window.webContents.send).not.toHaveBeenCalled()
    })

    test('only invokes the progress callback registered for the task', async () => {
      const mine = jest.fn()
      const other = jest.fn()
      pool.onProgress('mine', mine)
      pool.onProgress('other', other)

      await pool.enqueue(task('mine', 'import'))
      await flush()
      latest().emit('message', { type: 'progress', current: 1, total: 2 })

      expect(mine).toHaveBeenCalled()
      expect(other).not.toHaveBeenCalled()
    })
  })

  describe('Result delivery', () => {
    test('delivers a successful result with duration and marks complete', async () => {
      const onResult = jest.fn()
      pool.onResult('ok-task', onResult)
      await pool.enqueue(task('ok-task', 'import'))
      await flush()

      latest().emit('message', { success: true, result: { imported: 3 } })
      await flush()

      expect(onResult).toHaveBeenCalledTimes(1)
      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: 'ok-task', success: true, result: { imported: 3 } })
      )
      expect(onResult.mock.calls[0][0].duration).toEqual(expect.any(Number))
      expect(pool.getStatus('ok-task')).toBe('complete')
      expect(latest().terminate).toHaveBeenCalled()
      expect((pool as any).activeJobs.has('ok-task')).toBe(false)
    })

    test('delivers a failed result and emits an error event', async () => {
      const onResult = jest.fn()
      const onProgress = jest.fn()
      pool.onResult('fail-task', onResult)
      pool.onProgress('fail-task', onProgress)
      await pool.enqueue(task('fail-task', 'import'))
      await flush()

      latest().emit('message', {
        success: false,
        error: { code: 'IMPORT_FAILED', message: 'bad rows' }
      })
      await flush()

      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: { code: 'IMPORT_FAILED', message: 'bad rows' } })
      )
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', error: { code: 'IMPORT_FAILED', message: 'bad rows' } })
      )
      expect(pool.getStatus('fail-task')).toBe('error')
    })

    test('marks error when the worker process emits an error', async () => {
      const onResult = jest.fn()
      pool.onResult('crash-task', onResult)
      await pool.enqueue(task('crash-task', 'import'))
      await flush()

      latest().emit('error', new Error('worker boom'))
      await flush()

      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: { code: 'WORKER_ERROR', message: 'worker boom' }
        })
      )
      expect(pool.getStatus('crash-task')).toBe('error')
    })

    test('marks error when the worker exits non-zero without a result', async () => {
      const onResult = jest.fn()
      pool.onResult('exit-task', onResult)
      await pool.enqueue(task('exit-task', 'import'))
      await flush()

      latest().emit('exit', 1)
      await flush()

      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: expect.objectContaining({ code: 'TASK_ERROR' }) })
      )
      expect(pool.getStatus('exit-task')).toBe('error')
    })

    test('keeps cancel state when a cancelled worker exits', async () => {
      await pool.enqueue(task('cancel-exit', 'import'))
      await flush()

      pool.cancel('cancel-exit')
      latest().emit('exit', 0)
      await flush()

      expect(pool.getStatus('cancel-exit')).toBe('cancel')
    })

    test('clears callbacks after the task finishes', async () => {
      pool.onResult('cleanup-task', jest.fn())
      pool.onProgress('cleanup-task', jest.fn())
      await pool.enqueue(task('cleanup-task', 'import'))
      await flush()

      latest().emit('message', { success: true, result: null })
      await flush()

      expect((pool as any).resultCallbacks.has('cleanup-task')).toBe(false)
      expect((pool as any).activeJobs.has('cleanup-task')).toBe(false)
    })
  })

  describe('Concurrency', () => {
    test('runs two tasks in parallel and completes them independently', async () => {
      await pool.enqueue(task('parallel-a', 'import'))
      await pool.enqueue(task('parallel-b', 'billing'))
      await flush()

      expect(FakeWorker.instances).toHaveLength(2)

      FakeWorker.instances[1].emit('message', { success: true, result: 'b' })
      await flush()

      expect(pool.getStatus('parallel-b')).toBe('complete')
      expect(pool.getStatus('parallel-a')).toBe('active')
    })
  })
})
