export interface Config {
  opengymUrl: string
  opengymToken: string
  haelanUrl: string
  haelanToken: string
  intervalMs: number
  /** For workouts that do not say where they were done. */
  timeZone: string
  dataDir: string
}

/** Every problem at once, so that nobody has to restart the container once per mistake. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = []
  const required = (name: string): string => {
    const value = env[name]?.trim() ?? ''
    if (value === '') problems.push(`${name} is not set`)
    return value
  }
  const token = (name: string): string => {
    const value = required(name)
    // One with a line break in it is refused by fetch, in a message that repeats the token.
    if (value !== '' && !/^[\x21-\x7e]+$/.test(value)) problems.push(`${name} must be one word without spaces or line breaks`)
    return value
  }
  const address = (name: string): string => {
    const value = required(name)
    if (value === '') return value
    const url = /^https?:\/\//.test(value) && URL.canParse(value) ? new URL(value) : null
    if (url === null) problems.push(`${name} must be an address that starts with http:// or https://`)
    // Addresses are in the log, and fetch takes none with a password. The value itself is not repeated here.
    else if (url.username !== '' || url.password !== '') problems.push(`${name} must not have a user name or password in it`)
    else if (url.search !== '' || url.hash !== '') problems.push(`${name} must end before any ? or #`)
    return value.replace(/\/+$/, '')
  }
  const config = {
    opengymUrl: address('OPENGYM_URL'),
    opengymToken: token('OPENGYM_TOKEN'),
    // Haelan shows the address with this path beside a new token, so both forms are taken.
    haelanUrl: address('HAELAN_URL').replace(/\/api\/connect\/v1$/, ''),
    haelanToken: token('HAELAN_TOKEN'),
    intervalMs: Number(env.INTERVAL_MINUTES?.trim() || 5) * 60_000,
    timeZone: env.TZ?.trim() || 'UTC',
    dataDir: env.DATA_DIR?.trim() || '/data',
  }
  // A day at most: a longer wait does not fit the timer it is given to.
  if (!(config.intervalMs >= 60_000 && config.intervalMs <= 86_400_000)) problems.push('INTERVAL_MINUTES must be a number from 1 to 1440')
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: config.timeZone })
  } catch {
    problems.push(`TZ must be a time zone such as Europe/Amsterdam, got ${config.timeZone}`)
  }
  if (problems.length > 0) throw new Error(problems.join('; '))
  return config
}
