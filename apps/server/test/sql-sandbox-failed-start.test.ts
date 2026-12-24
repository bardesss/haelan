import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { PersonQuery, createTestDatabase, seedPerson } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { runSql, makeProjectionDir } from '../src/mcp/runSql.ts'

vi.mock('node:child_process', async (original) => {
  const real = await original<typeof childProcess>()
  return { ...real, fork: vi.fn(real.fork) }
})

// In its own file because `busy` in runSql.ts belongs to the module: if this went wrong it would
// refuse every later query of whatever file it shared.
let test: TestDatabase
let alice: PersonQuery
const node = process.execPath

beforeEach(() => {
  test = createTestDatabase()
  seedPerson(test.db, 'alice')
  alice = new PersonQuery(test.db, 'alice')
})
afterEach(() => {
  process.execPath = node
  test.cleanup()
})

const query = () => {
  const projection = makeProjectionDir()
  alice.writeProjection(projection.path)
  return { path: projection.path, result: runSql({ projectionPath: projection.path, sql: 'SELECT 1 AS one', cleanup: projection.remove }) }
}

describe('a child process that cannot start', () => {
  it('names no path, removes its file, and leaves the next query free to run', async () => {
    // fork() starts process.execPath, so a path that is not there fails the way a machine out of
    // processes or file handles does: an 'error' event and never an 'exit'.
    process.execPath = `${node}-missing`
    const failed = query()
    await expect(failed.result).rejects.toThrow(/^\[config\] the query could not be started\. Try again in a moment\.$/)
    expect(existsSync(dirname(failed.path))).toBe(false)

    process.execPath = node
    expect((await query().result).rows).toEqual([[1]])
  })

  it('does not free the lock of the next query when the failed start is reported twice', async () => {
    // Node reports it once for the spawn and once for the message that could not be sent, and
    // promises nothing about what runs in between.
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
})
