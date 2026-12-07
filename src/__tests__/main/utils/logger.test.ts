/**
 * Unit tests for the Logger.
 *
 * Logger is a singleton (private constructor) exposing debug/info/warn/error,
 * getLogs, clearLogs and setLogLevel. Tests drive the public API rather than
 * the removed fluent getLevel()/setLevel() helpers.
 */

import { Logger, LogLevel, logger } from '../../../main/utils/logger'

describe('Logger', () => {
  let consoleSpies: jest.SpyInstance[]

  beforeEach(() => {
    logger.clearLogs()
    logger.setLogLevel(LogLevel.DEBUG)
    consoleSpies = [
      jest.spyOn(console, 'debug').mockImplementation(() => {}),
      jest.spyOn(console, 'info').mockImplementation(() => {}),
      jest.spyOn(console, 'warn').mockImplementation(() => {}),
      jest.spyOn(console, 'error').mockImplementation(() => {})
    ]
  })

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore())
    logger.clearLogs()
    logger.setLogLevel(LogLevel.DEBUG)
  })

  test('getInstance always returns the same singleton', () => {
    expect(Logger.getInstance()).toBe(Logger.getInstance())
    expect(Logger.getInstance()).toBe(logger)
  })

  test('debug/info/warn/error record entries at the matching level', () => {
    logger.debug('d', 'ctx')
    logger.info('i')
    logger.warn('w')
    logger.error('e')

    const entries = logger.getLogs()
    expect(entries).toHaveLength(4)
    expect(entries.map((e) => e.level)).toEqual([
      LogLevel.DEBUG,
      LogLevel.INFO,
      LogLevel.WARN,
      LogLevel.ERROR
    ])
    expect(entries.map((e) => e.message)).toEqual(['d', 'i', 'w', 'e'])
    expect(entries[0].context).toBe('ctx')
  })

  test('error entries retain the attached Error object', () => {
    const cause = new Error('boom')
    logger.error('failed', cause)

    const [entry] = logger.getLogs(LogLevel.ERROR)
    expect(entry.message).toBe('failed')
    expect(entry.error).toBe(cause)
    expect(entry.timestamp).toEqual(expect.any(String))
  })

  test('setLogLevel filters out lower-severity entries and console output', () => {
    logger.setLogLevel(LogLevel.WARN)
    logger.debug('hidden')
    logger.info('hidden')
    logger.warn('shown')

    const entries = logger.getLogs()
    expect(entries).toHaveLength(1)
    expect(entries[0].message).toBe('shown')
    expect(console.debug).not.toHaveBeenCalled()
    expect(console.info).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  test('getLogs(level) returns entries at or above the requested severity', () => {
    logger.debug('d')
    logger.info('i')
    logger.warn('w')
    logger.error('e')

    expect(logger.getLogs(LogLevel.INFO).map((e) => e.message)).toEqual(['i', 'w', 'e'])
    expect(logger.getLogs(LogLevel.ERROR).map((e) => e.message)).toEqual(['e'])
    expect(logger.getLogs(LogLevel.DEBUG)).toHaveLength(4)
  })

  test('clearLogs empties the buffer', () => {
    logger.info('one')
    logger.clearLogs()

    expect(logger.getLogs()).toEqual([])
  })

  test('bounds the in-memory buffer at the configured maximum', () => {
    for (let i = 0; i < 1205; i++) {
      logger.info(`message-${i}`)
    }

    const entries = logger.getLogs()
    expect(entries).toHaveLength(1000)
    expect(entries[0].message).toBe('message-205')
    expect(entries[999].message).toBe('message-1204')
  })

  test('getLogs returns a copy, so callers cannot mutate internal state', () => {
    logger.info('immutable')
    const first = logger.getLogs()
    first.pop()

    expect(logger.getLogs()).toHaveLength(1)
  })
})
