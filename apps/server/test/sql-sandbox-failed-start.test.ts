import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { PersonQuery, createTestDatabase, seedPerson } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { SQL_DEADLINE_MS, runSql, makeProjectionDir } from '../src/mcp/runSql.ts'
import { SANDBOX_BUDGET_MS, holdDeadline, stopLeftBehind, withRealDeadline } from './sqlSandboxLoad.ts'

vi.mock('node:child_process', async (original) => {
  const real = await original<typeof childProcess>()
  return { ...real, fork: vi.fn(real.fork) }
})
vi.setConfig({ testTimeout: SANDBOX_BUDGET_MS, hookTimeout: SANDBOX_BUDGET_MS })

// In its own file because `busy` in runSql.ts belongs to the module: if this went wrong it would
// refuse every later query of whatever file it shared.
let test: TestDatabase
let alice: PersonQuery
let logged: MockInstance<typeof console.error>
const node = process.execPath

beforeEach(() => {
  // Every case here logs the cause for whoever runs the server.
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  test = createTestDatabase()
  seedPerson(test.db, 'alice')
  alice = new PersonQuery(test.db, 'alice')
  holdDeadline()
})
afterEach(async () => {
  process.execPath = node
  await stopLeftBehind()
  test.cleanup()
  vi.restoreAllMocks()
})

const query = () => {
  const projection = makeProjectionDir()
  alice.writeProjection(projection.path)
  return { path: projection.path, result: runSql({ projectionPath: projection.path, sql: 'SELECT 1 AS one', cleanup: projection.remove }) }
}

describe('a child process that cannot start', () => {
  it('names no path, removes its file, and leaves the next query free to run', async () => {
    // fork() starts process.execPath, so a path that is not there fails the way a machine out of
    // processes does: an 'error' event and never an 'exit'.
    process.execPath = `${node}-missing`
    const failed = query()
    await expect(failed.result).rejects.toThrow(/^\[config\] the query could not be started\. Try again in a moment\.$/)
    expect(existsSync(dirname(failed.path))).toBe(false)
    expect(String(logged.mock.calls[0])).toContain('ENOENT')

    process.execPath = node
    expect((await query().result).rows).toEqual([[1]])
  })

  it('does not free the lock of the next query when the failed start is reported twice', async () => {
    // Seen from Node when a message is sent to a child that never started. runSql.ts sends none now,
    // and this keeps a second report harmless whatever causes it.
    const child = Object.assign(new EventEmitter(), { pid: undefined, send: () => true, kill: () => false })
    vi.mocked(childProcess.fork).mockReturnValueOnce(child as unknown as childProcess.ChildProcess)
    const failed = query()
    child.emit('error', new Error('spawn EAGAIN'))
    await expect(failed.result).rejects.toThrow(/could not be started/)

    const next = query()
    child.emit('error', new Error('write EPIPE'))
    await expect(query().result).rejects.toThrow(/already running/)
    expect((await next.result).rows).toEqual([[1]])
  })

  it('says the same without file handles to spare, when the child comes back unable to send', async () => {
    // Measured on Linux: on EMFILE fork() returns a child with no pid and no send() at all.
    const child = Object.assign(new EventEmitter(), { pid: undefined })
    vi.mocked(childProcess.fork).mockReturnValueOnce(child as unknown as childProcess.ChildProcess)
    const failed = query()
    child.emit('error', new Error('spawn EMFILE'))
    await expect(failed.result).rejects.toThrow(/could not be started/)
    expect((await query().result).rows).toEqual([[1]])
  })

  it('says the same without memory to spare, when fork() itself throws', async () => {
    vi.mocked(childProcess.fork).mockImplementationOnce(() => { throw new Error('spawn ENOMEM') })
    const failed = query()
    await expect(failed.result).rejects.toThrow(/could not be started/)
    expect(existsSync(dirname(failed.path))).toBe(false)
    expect((await query().result).rows).toEqual([[1]])
  })
})

describe('a query that has not started by the deadline', () => {
  it('is put down to a busy server, not to the query', async () => {
    // The child is real and simply not given its query yet, which is where a slow start leaves it.
    const { fork } = await vi.importActual<typeof childProcess>('node:child_process')
    vi.mocked(childProcess.fork).mockImplementationOnce(((...args: Parameters<typeof fork>) => {
      const child = fork(...args)
      child.send = () => true
      return child
    }) as typeof fork)
    const late = query()
    vi.advanceTimersByTime(SQL_DEADLINE_MS)
    await expect(late.result).rejects.toThrow(
      /^\[config\] the server was too busy to start that query within 5 seconds\. Try again in a moment\.$/,
    )
    await stopLeftBehind()
    expect(existsSync(dirname(late.path))).toBe(false)
    holdDeadline()
    expect((await query().result).rows).toEqual([[1]])
  })
})

describe('a child process that starts and never gets its query', () => {
  it('is stopped at the deadline, so the next query can run', async () => {
    withRealDeadline()
    const { fork } = await vi.importActual<typeof childProcess>('node:child_process')
    vi.mocked(childProcess.fork).mockImplementationOnce(((...args: Parameters<typeof fork>) => {
      const child = fork(...args)
      child.send = () => process.nextTick(() => child.emit('error', new Error('write EPIPE'))) as never
      return child
    }) as typeof fork)
    const failed = query()
    await expect(failed.result).rejects.toThrow(/could not be started/)
    await expect(query().result).rejects.toThrow(/already running/)
    await vi.waitFor(() => expect(existsSync(dirname(failed.path))).toBe(false), { timeout: SQL_DEADLINE_MS + 5000, interval: 100 })
    holdDeadline()
    expect((await query().result).rows).toEqual([[1]])
  })
})
