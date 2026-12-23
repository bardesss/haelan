import { onTestFinished } from 'vitest'

/**
 * Holds the named requests open for the rest of the test, as an instance that has not answered yet.
 *
 * For a test that mounts a whole page to read one part of it. The other parts start queries of
 * their own, and what those would answer is not what the test is about, so they stay loading.
 *
 * The paths are listed rather than matched loosely: anything not named goes to the fetch that was
 * there before, which is the guard in vitest.setup.ts, so a page that gains a query fails here by
 * name instead of being quietly absorbed.
 *
 * Call it from a test or a beforeEach. It undoes itself once the test and its afterEach hooks are
 * done, so requests started by an unmount are covered too.
 */
export function leaveUnanswered(paths: readonly string[]): void {
  const before = globalThis.fetch
  const held = ((input: RequestInfo | URL, init?: RequestInit) =>
    paths.includes(String(input)) ? new Promise<Response>(() => {}) : before(input, init)) as typeof fetch
  globalThis.fetch = held
  // Only while this is still the installed one. A test that put its own stub in first has taken it
  // out again by now, and restoring `before` would bring that stub back for every test after it.
  onTestFinished(() => { if (globalThis.fetch === held) globalThis.fetch = before })
}
