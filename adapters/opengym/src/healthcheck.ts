import { isHealthy } from './health.ts'

process.exit(isHealthy(Date.now()) ? 0 : 1)
