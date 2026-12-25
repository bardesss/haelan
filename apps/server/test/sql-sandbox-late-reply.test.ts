import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as childProcess from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PersonQuery, createTestDatabase, seedPerson } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { SQL_DEADLINE_MS, runSql, makeProjectionDir } from '../src/mcp/runSql.ts'
import { SANDBOX_BUDGET_MS, holdDeadline, stopLeftBehind, untilRunning } from './sqlSandboxLoad.ts'

vi.mock('node:child_process', async (original) => {
  const real = await original<typeof childProcess>()
  return { ...real, fork: vi.fn(real.fork) }
})
vi.setConfig({ testTimeout: SANDBOX_BUDGET_MS, hookTimeout: SANDBOX_BUDGET_MS })

// Node can report a child's exit before the last message it sent: seen on Windows, the answer 430 ms
// after the exit. When that happens is not ours to choose, so most of these children are made up and
// report in the order a test gives them. In its own file for the reason failed-start is in one.
let test: TestDatabase
let alice: PersonQuery

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'alice')
  alice = new PersonQuery(test.db, 'alice')
  holdDeadline()
})
afterEach(async () => {
  await stopLeftBehind()
  test.cleanup()
})

const query = (sql = 'SELECT 1 AS one') => {
  const projection = makeProjectionDir()
  alice.writeProjection(projection.path)
  const cleanup = vi.fn(projection.remove)
  return { cleanup, result: runSql({ projectionPath: projection.path, sql, cleanup }) }
}

/** A query on a made-up child that has started it and then exited, with its channel still open. */
const exitedQuery = () => {
  const kill = vi.fn(() => false)
  const child = Object.assign(new EventEmitter(), { pid: 1, exitCode: 0, signalCode: null, connected: true, send: () => true, kill })
  vi.mocked(childProcess.fork).mockReturnValueOnce(child as unknown as ChildProcess)
  const asked = query()
  child.emit('message', { kind: 'running' })
  child.emit('exit', 0)
  return { ...asked, child, kill }
}
const answer = { kind: 'ok', columns: ['one'], rows: [[1]], truncated: false, textTruncated: false }
const STOPPED = /^\[config\] the query was stopped before it finished\.$/

describe('a child whose exit is seen before its last message', () => {
  it('gives the rows that arrive after the exit', async () => {
    const { child, result, cleanup } = exitedQuery()
    child.emit('message', answer)
    child.emit('disconnect')
    expect((await result).rows).toEqual([[1]])
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('gives the refusal that arrives after the exit', async () => {
    const { child, result } = exitedQuery()
    child.emit('message', { kind: 'error', name: 'SqliteError', message: 'no such table: nope', code: 'SQLITE_ERROR' })
    await expect(result).rejects.toThrow(/no such table: nope/)
  })

  it('lets the next query run while it waits, and frees nothing of that one when it is done', async () => {
    const { child, result, cleanup } = exitedQuery()
    expect(cleanup).toHaveBeenCalledTimes(1)
    const next = query()
    child.emit('message', answer)
    child.emit('disconnect')
    expect((await result).rows).toEqual([[1]])
    await expect(query().result).rejects.toThrow(/already running/)
    expect((await next.result).rows).toEqual([[1]])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(next.cleanup).toHaveBeenCalledTimes(1)
  })

  it('does not wait past the deadline for a channel that never closes', async () => {
    const { result, cleanup, kill } = exitedQuery()
    vi.advanceTimersByTime(SQL_DEADLINE_MS)
    await expect(result).rejects.toThrow(STOPPED)
    expect(kill).not.toHaveBeenCalled()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})

describe('a child that ends without an answer', () => {
  it('is refused as stopped once its channel closes, with no deadline involved', async () => {
    const { child, result } = exitedQuery()
    child.emit('disconnect')
    await expect(result).rejects.toThrow(STOPPED)
  })

  it('says the same when the channel closes before the exit is seen', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 1, exitCode: 1, signalCode: null, connected: false, send: () => true, kill: () => false })
    vi.mocked(childProcess.fork).mockReturnValueOnce(child as unknown as ChildProcess)
    const { result } = query()
    child.emit('disconnect')
    child.emit('exit', 1)
    await expect(result).rejects.toThrow(STOPPED)
  })

  it('says the same of a real one that is killed from outside, and the next query runs', async () => {
    const { result, cleanup } = query('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT count(*) FROM c')
    const refused = expect(result).rejects.toThrow(STOPPED)
    await untilRunning()
    ;(vi.mocked(childProcess.fork).mock.results.at(-1)!.value as ChildProcess).kill('SIGKILL')
    await refused
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect((await query().result).rows).toEqual([[1]])
  })
})
