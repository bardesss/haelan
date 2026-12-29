import { setTimeout as wait } from 'node:timers/promises'
import { readConfig } from './config.ts'
import type { Config } from './config.ts'
import { markHealthy, markUnhealthy } from './health.ts'
import { RefusedTokenError } from './http.ts'
import { Sync } from './sync.ts'

const log = (line: string): void => console.log(`${new Date().toISOString()} ${line}`)

// The first process of a container gets no default for these, and would be killed after ten seconds.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0))

let config: Config
try {
  config = readConfig(process.env)
} catch (error) {
  log((error as Error).message)
  process.exit(1)
}

markUnhealthy()
const sync = new Sync({ config, fetch: globalThis.fetch, now: Date.now, log })
for (;;) {
  try {
    await sync.round()
    // Two rounds may fail before the container counts as unhealthy: a rebuild of Haelan takes a while.
    markHealthy(Date.now() + 3 * config.intervalMs)
  } catch (error) {
    log((error as Error).message)
    if (error instanceof RefusedTokenError) break
  }
  await wait(config.intervalMs)
}

// Not an exit: Docker would start it again, and it would ask with the same token for ever.
markUnhealthy()
log('stopped. Make a new token, set it, and start the container again.')
setInterval(() => {}, 2 ** 30)
