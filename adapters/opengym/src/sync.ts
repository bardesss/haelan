import { createHash } from 'node:crypto'
import type { Config } from './config.ts'
import { RefusedBodyError, request } from './http.ts'
import type { Fetch, Server } from './http.ts'
import { readMemory, writeMemory } from './memory.ts'
import type { Memory } from './memory.ts'
import { translate } from './translate.ts'
import type { ConnectWorkout } from './translate.ts'

/** Haelan takes 200. Fewer keep one answer short while a long history comes in. */
const BATCH = 100
/** A Haelan that was restored from a backup lost workouts that were sent since. This brings them back. */
const RESEND_AFTER_MS = 86_400_000

export interface SyncDeps { config: Config, fetch: Fetch, now: () => number, log: (line: string) => void }

const fingerprint = (workout: ConnectWorkout): string => createHash('sha256').update(JSON.stringify(workout)).digest('hex')
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

export class Sync {
  readonly #deps: SyncDeps
  readonly #opengym: Server
  readonly #haelan: Server
  #memory: Memory | null = null
  /** Not in the file: a restart sends everything again. */
  #sentAllAtMs: number | null = null
  /** The fingerprint of each workout Haelan refused, so that it is not asked and logged every round. */
  readonly #refused = new Map<string, string>()
  readonly #namedUnknown = new Set<string>()

  constructor(deps: SyncDeps) {
    this.#deps = deps
    const { config, fetch } = deps
    this.#opengym = { name: 'openGym', url: config.opengymUrl, token: config.opengymToken, fetch }
    this.#haelan = { name: 'Haelan', url: config.haelanUrl, token: config.haelanToken, fetch }
  }

  /** Brings Haelan up to date. After an error the next round does what this one did not. */
  async round(): Promise<void> {
    const { config, log, now } = this.#deps
    const memory = this.#memory ??= await this.#connect()
    const all = this.#sentAllAtMs === null || now() - this.#sentAllAtMs >= RESEND_AFTER_MS
    if (!all && memory.revision === revisionOf(await request(this.#opengym, 'GET', '/api/token/data/rev'))) return

    const startedAtMs = now()
    const answer = await request(this.#opengym, 'GET', '/api/token/data')
    const revision = revisionOf(answer)
    // Null for a profile that never stored anything.
    const state = answer.state as Record<string, unknown> | null | undefined
    // Never read as "no workouts": that would delete every one of them from Haelan.
    if (!Array.isArray(state?.workouts)) {
      if (state?.workouts != null) throw new Error('openGym answers with workouts in a form this version does not know')
      log('openGym gives no workouts. If there should be some, make a token with Workouts set to See.')
      this.#sentAllAtMs = startedAtMs
      this.#save({ ...memory, revision })
      return
    }

    const found = translate(state, config.timeZone)
    const next = new Map(found.workouts.map((workout) => [workout.id, fingerprint(workout)]))
    const due = found.workouts.filter(({ id }) => all || (memory.sent[id] !== next.get(id) && this.#refused.get(id) !== next.get(id)))
    let changed = 0
    for (let at = 0; at < due.length; at += BATCH) changed += await this.#send(due.slice(at, at + BATCH), next)

    // After the sending: a workout that was logged again under a new id is never missing in between.
    // By presence and not by what was sent, so that one that no longer translates is not deleted.
    const gone = Object.keys(memory.sent).filter((id) => !found.present.has(id))
    for (const id of gone) {
      await request(this.#haelan, 'DELETE', `/api/connect/v1/workouts/${encodeURIComponent(id)}`)
      delete memory.sent[id]
      this.#save(memory)
    }
    for (const id of this.#refused.keys()) if (!found.present.has(id)) this.#refused.delete(id)

    if (all) this.#sentAllAtMs = startedAtMs
    this.#save({ ...memory, revision })
    if (all || due.length > 0 || gone.length > 0) {
      log(`sent ${plural(due.length, 'workout')}, ${changed} new or changed in Haelan, ${gone.length} deleted`)
    }
    if (all) {
      if (found.withoutTimes > 0) log(`left out ${plural(found.withoutTimes, 'workout')} without a start and end time`)
      if (found.withoutId > 0) log(`left out ${plural(found.withoutId, 'workout')} without an id`)
      if (found.withoutSets > 0) log(`left out ${plural(found.withoutSets, 'workout')} without sets of reps or time, such as cardio`)
      if (found.distanceSets > 0) log(`left out ${plural(found.distanceSets, 'set')} with only a distance`)
    }
    for (const id of found.unknownExercises) {
      if (this.#namedUnknown.has(id)) continue
      this.#namedUnknown.add(id)
      log(`exercise ${id} is not in the list of this version, so its number is its name. A newer version may know it.`)
    }
  }

  /** Who is on both ends, and what is remembered of exactly that pair. */
  async #connect(): Promise<Memory> {
    const { config, log } = this.#deps
    const { user } = await request(this.#opengym, 'GET', '/api/token/me') as { user?: { id?: unknown } }
    const { sourceName } = await request(this.#haelan, 'GET', '/api/connect/v1/me')
    if (user?.id === undefined || typeof sourceName !== 'string') throw new Error('openGym or Haelan does not say whose token this is: is the address right?')
    const connection = JSON.stringify([user.id, sourceName])
    log(`connected: workouts of openGym go to Haelan as ${sourceName}`)
    const memory = readMemory(config.dataDir, log)
    if (memory?.connection === connection) return memory
    if (memory !== null) log('this is another openGym profile or another source than before, so it starts anew and deletes nothing of the old one')
    return { connection, revision: null, sent: {} }
  }

  #save(memory: Memory): void {
    this.#memory = memory
    writeMemory(this.#deps.config.dataDir, memory)
  }

  /**
   * Sends these and answers how many Haelan did not have yet. Haelan refuses a request whole and names
   * the first workout that is wrong, so that one is left out and the rest is sent again.
   */
  async #send(batch: ConnectWorkout[], fingerprints: Map<string, string>): Promise<number> {
    let rest = batch
    while (rest.length > 0) {
      try {
        const { changed } = await request(this.#haelan, 'POST', '/api/connect/v1/workouts', { workouts: rest })
        const memory = this.#memory!
        for (const { id } of rest) {
          memory.sent[id] = fingerprints.get(id)!
          this.#refused.delete(id)
        }
        this.#save(memory)
        return typeof changed === 'number' ? changed : 0
      } catch (error) {
        if (!(error instanceof RefusedBodyError)) throw error
        if (error.status === 413 && rest.length > 1) {
          const half = Math.ceil(rest.length / 2)
          return await this.#send(rest.slice(0, half), fingerprints) + await this.#send(rest.slice(half), fingerprints)
        }
        const named = /^workouts\[(\d+)\]/.exec(error.message)
        const bad = rest[named ? Number(named[1]) : error.status === 413 ? 0 : -1]
        // Not about one workout, so leaving any of them out would not help.
        if (bad === undefined) throw new Error(`Haelan refuses the request: ${error.message}`)
        if (this.#refused.get(bad.id) !== fingerprints.get(bad.id)) {
          this.#deps.log(`left out workout ${bad.id} of ${bad.startedAt.slice(0, 10)}, which Haelan refuses: ${error.message}`)
          this.#refused.set(bad.id, fingerprints.get(bad.id)!)
        }
        rest = rest.filter((workout) => workout !== bad)
      }
    }
    return 0
  }
}

/** Both parts: a restored openGym can reach the same number again with other contents. */
const revisionOf = ({ rev, wid }: Record<string, unknown>): string => JSON.stringify([rev ?? null, wid ?? null])
