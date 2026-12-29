import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Holds until when the last good round counts. Not on the volume: a new container has yet to prove itself. */
const FILE = join(tmpdir(), 'haelan-opengym-healthy-until')

export const markHealthy = (untilMs: number): void => writeFileSync(FILE, String(untilMs))
export const markUnhealthy = (): void => rmSync(FILE, { force: true })

export function isHealthy(nowMs: number): boolean {
  try { return Number(readFileSync(FILE, 'utf8')) > nowMs } catch { return false }
}
