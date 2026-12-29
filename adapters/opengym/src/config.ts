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
  const address = (name: string): string => {
    const value = required(name)
    if (value !== '' && !/^https?:\/\/[^/]/.test(value)) problems.push(`${name} must start with http:// or https://`)
    return value.replace(/\/+$/, '')
  }
  const config = {
    opengymUrl: address('OPENGYM_URL'),
    opengymToken: required('OPENGYM_TOKEN'),
    // Haelan shows the address with this path beside a new token, so both forms are taken.
    haelanUrl: address('HAELAN_URL').replace(/\/api\/connect\/v1$/, ''),
    haelanToken: required('HAELAN_TOKEN'),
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
