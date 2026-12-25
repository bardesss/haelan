import { fork } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { expect, vi } from 'vitest'

/**
 * Keeps the sql_query sandbox tests about the sandbox rather than about how busy the machine is.
 *
 * SQL_DEADLINE_MS is wall-clock time and starts before the child process does. That is right for a
 * caller, who waits just as long either way, but on a loaded machine `SELECT 1` can spend all of it
 * on starting Node. So it is held back, and a test that is about it says when it has passed.
 *
 * A file that uses this mocks `node:child_process` with a `fork` that is `vi.fn(real.fork)`.
 */

/** For tests and hooks alike: a slow start or stop is the machine's work, and this only notices a hang. */
export const SANDBOX_BUDGET_MS = 60_000

/** Holds back every timeout made from here on, SQL_DEADLINE_MS among them. Vitest's own still run. */
export function holdDeadline(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}

export function withRealDeadline(): void {
  vi.useRealTimers()
}

/** Until the query sent last is with SQLite, so that a deadline from here on is about the query itself. */
export async function untilRunning(): Promise<void> {
  const child = vi.mocked(fork).mock.results.at(-1)!.value as ChildProcess
  const [first] = await once(child, 'message') as [unknown]
  expect(first).toEqual({ kind: 'running' })
}

/**
 * Ends what a test left running, and waits until it is gone. runSql.ts frees its lock when the child
 * exits, so without this a test that ran out of time has every later one refused as "already running".
 */
export async function stopLeftBehind(): Promise<void> {
  const mock = vi.mocked(fork).mock
  const children = mock.results.flatMap((r) => (r.type === 'return' ? [r.value as ChildProcess] : []))
  vi.mocked(fork).mockClear()
  await Promise.all(children.map(async (child) => {
    // No pid: it never started, or a test made it up. Then there is no exit to wait for.
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
    const gone = once(child, 'exit')
    child.kill('SIGKILL')
    await gone
  }))
  vi.useRealTimers()
}
