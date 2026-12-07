/**
 * WorkerPool integration: queue -> worker -> progress/result plumbing.
 *
 * Exercises the pool end to end through its public surface with worker_threads
 * replaced by an EventEmitter double (the real worker files are bundled by
 * electron-vite and are not present under Jest).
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

import { WorkerPool, WorkerTask } from '../../main/utils/workerPool'

const { FakeWorker } = jest.requireMock('worker_threads') as { FakeWorker: any }

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const makeTask = (id: string, overrides: Partial<WorkerTask> = {}): WorkerTask => ({
  id,
  type: 'import',
  data: { batch: id },
  ...overrides
})

describe('Worker Pool Integration Tests', () => {
  let workerPool: WorkerPool

  beforeEach(() => {
    FakeWorker.instances.length = 0
    workerPool = new WorkerPool()
  })

  describe('Worker thread integration', () => {
    test('creates a worker, posts the task and returns its id', async () => {
      const taskId = await workerPool.enqueue(makeTask('exec-1'))
      await flush()

      expect(taskId).toBe('exec-1')
      expect(FakeWorker.instances).toHaveLength(1)
      expect(FakeWorker.instances[0].postMessage).toHaveBeenCalledWith({
        task: expect.objectContaining({ id: 'exec-1', type: 'import' })
      })
    })

    test('forwards worker progress messages to the registered listener', async () => {
      const events: any[] = []
      workerPool.onProgress('msg-1', (event) => events.push(event))
      await workerPool.enqueue(makeTask('msg-1'))
      await flush()

      FakeWorker.instances[0].emit('message', { type: 'progress', current: 50, total: 100 })

      expect(events.map((e) => e.type)).toEqual(['start', 'progress'])
      expect(events[1]).toMatchObject({ taskId: 'msg-1', current: 50, total: 100 })
    })

    test('terminates the worker when the task finishes', async () => {
      await workerPool.enqueue(makeTask('term-1'))
      await flush()

      FakeWorker.instances[0].emit('message', { success: true, result: 'done' })
      await flush()

      expect(FakeWorker.instances[0].terminate).toHaveBeenCalledTimes(1)
    })

    test('surfaces worker errors as a failed result', async () => {
      const results: any[] = []
      workerPool.onResult('err-1', (result) => results.push(result))
      await workerPool.enqueue(makeTask('err-1'))
      await flush()

      FakeWorker.instances[0].emit('error', new Error('Worker processing failed'))
      await flush()

      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({
        success: false,
        error: { code: 'WORKER_ERROR', message: 'Worker processing failed' }
      })
    })

    test('drains the queue as workers finish', async () => {
      await workerPool.enqueue(makeTask('drain-a'))
      await workerPool.enqueue(makeTask('drain-b'))
      await workerPool.enqueue(makeTask('drain-c'))
      await flush()

      expect(workerPool.getStatus('drain-c')).toBe('queued')

      FakeWorker.instances[0].emit('message', { success: true, result: 'a' })
      await flush()

      expect(workerPool.getStatus('drain-c')).toBe('active')
      expect(FakeWorker.instances).toHaveLength(3)
    })
  })

  describe('Concurrency', () => {
    test('never runs more than two tasks at once', async () => {
      for (let i = 0; i < 6; i++) {
        await workerPool.enqueue(makeTask(`concurrent-${i}`))
      }
      await flush()

      expect(FakeWorker.instances).toHaveLength(2)
      expect(workerPool.getStatus('concurrent-5')).toBe('queued')
    })

    test('handles many enqueues without losing tasks', async () => {
      const ids = await Promise.all(
        Array.from({ length: 25 }, (_v, i) => workerPool.enqueue(makeTask(`bulk-${i}`)))
      )

      expect(new Set(ids).size).toBe(25)
      expect((workerPool as any).taskQueue.length + (workerPool as any).activeJobs.size).toBe(25)
    })
  })

  describe('Cancellation', () => {
    test('cancels queued tasks', async () => {
      await workerPool.enqueue(makeTask('cancel-q1'))
      await workerPool.enqueue(makeTask('cancel-q2'))
      await workerPool.enqueue(makeTask('cancel-q3'))
      await flush()

      workerPool.cancel('cancel-q3')

      expect(workerPool.getStatus('cancel-q3')).toBe('cancel')
    })

    test('cancels active tasks and keeps the cancel state', async () => {
      await workerPool.enqueue(makeTask('cancel-a1'))
      await flush()

      workerPool.cancel('cancel-a1')
      FakeWorker.instances[0].emit('message', { success: true, result: 'late' })
      await flush()

      expect(workerPool.getStatus('cancel-a1')).toBe('cancel')
    })

    test('cancelling twice is safe', async () => {
      await workerPool.enqueue(makeTask('cancel-twice'))
      await flush()

      workerPool.cancel('cancel-twice')
      expect(() => workerPool.cancel('cancel-twice')).not.toThrow()
      expect(workerPool.getStatus('cancel-twice')).toBe('cancel')
    })
  })

  describe('Resource management', () => {
    test('releases active job bookkeeping after completion', async () => {
      await workerPool.enqueue(makeTask('res-1'))
      await workerPool.enqueue(makeTask('res-2'))
      await flush()

      FakeWorker.instances[0].emit('message', { success: true, result: 1 })
      FakeWorker.instances[1].emit('message', { success: true, result: 2 })
      await flush()

      expect((workerPool as any).activeJobs.size).toBe(0)
      expect((workerPool as any).activeWorkers.size).toBe(0)
      expect((workerPool as any).resultCallbacks.size).toBe(0)
    })
  })
})
