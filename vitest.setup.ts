// Runs before every test file; see setupFiles in vitest.config.ts for why this exists.
import { afterAll, afterEach, expect } from 'vitest'

declare global {
  // TypeScript only puts a declared global on globalThis when it is declared with `var`.
  var IS_REACT_ACT_ENVIRONMENT: boolean
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// No component test may reach the network. happy-dom's fetch is a real one and resolves a relative
// path against its default origin, localhost:3000, so a page test that forgot a query sent a real
// request there: noise when nothing listens, and somebody else's answer when something does.
//
// Failing the test is what makes the omission visible. Rejecting alone would not, because apiSend
// turns any thrown fetch into an ordinary 'unreachable' error and the page renders on. A test that
// installs its own fetch replaces this one and restores it afterwards; one that only needs a
// request to stay open uses apps/web/test/leaveUnanswered.ts.
//
// Only where there is a window: the server tests run in node and talk to servers they started.
if (typeof window !== 'undefined') {
  let stray: string[] = []

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const request = `${init?.method ?? 'GET'} ${url}`
    // Named here rather than when it is reported: a request sent while a test is being torn down
    // is only seen by a later check, which would otherwise blame the wrong test.
    stray.push(`${request} (from "${expect.getState().currentTestName ?? 'outside a test'}")`)
    throw new TypeError(`unstubbed request in a test: ${request}`)
  }) as typeof fetch

  const failOnStrayRequests = () => {
    const seen = stray
    stray = []
    if (seen.length > 0) throw new Error(`unstubbed requests:\n  ${seen.join('\n  ')}`)
  }
  afterEach(failOnStrayRequests)
  afterAll(failOnStrayRequests)
}
