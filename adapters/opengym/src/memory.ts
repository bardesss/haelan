import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** What the adapter knows of earlier rounds. Without it everything is sent again, and that changes nothing in Haelan. */
export interface Memory {
  /** Whose workouts these are and under which source they went. For another pair nothing below holds. */
  connection: string
  /** The revision of openGym that was handled to the end, or null. */
  revision: string | null
  /** A fingerprint per workout that Haelan has. Only these can be deleted there. */
  sent: Record<string, string>
}

const VERSION = 1
const fileIn = (dir: string): string => join(dir, 'memory.json')
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function readMemory(dir: string, log: (line: string) => void): Memory | null {
  let content: string
  try {
    content = readFileSync(fileIn(dir), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    const { version, connection, revision, sent } = JSON.parse(content) as Record<string, unknown>
    if (version === VERSION && typeof connection === 'string' && isRecord(sent)) {
      return { connection, revision: typeof revision === 'string' ? revision : null, sent: sent as Record<string, string> }
    }
  } catch { /* Said below. */ }
  log(`${fileIn(dir)} cannot be read, so everything is sent again. Workouts deleted in openGym since the last round stay in Haelan.`)
  return null
}

/** Beside the old one and then in its place, so that a stop halfway leaves one that is whole. */
export function writeMemory(dir: string, memory: Memory): void {
  mkdirSync(dir, { recursive: true })
  const next = `${fileIn(dir)}.next`
  writeFileSync(next, JSON.stringify({ version: VERSION, ...memory }))
  renameSync(next, fileIn(dir))
}
