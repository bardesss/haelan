import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTestDatabase } from '../src/testing/fixtures.ts'
import { KEPT_AT, MONDAY, TUESDAY, openHousehold } from './sharedReadingsHarness.ts'
import type { Household, Reading } from './sharedReadingsHarness.ts'

// Random series of phone uploads, deletions and syncs over a few moments, so that entries keep
// landing on the same stored readings. For a longer run:
//   SHARED_READINGS_SERIES=250 SHARED_READINGS_FROM=1000 pnpm vitest run packages/core/test/shared-readings-random.test.ts
const COUNT = Number(process.env.SHARED_READINGS_SERIES ?? 0)
const FROM = Number(process.env.SHARED_READINGS_FROM ?? 0)
// Without that, a few that each fail when a part of the rebuild is left out: 5, 36, 77 and 79 the
// deletions in their order, 5 and 36 the repeated answers, 77 and 79 the deletions that ended, 60, 77
// and 79 the order of storage, 79 the deletions that turn out to be placed too early, 251 the second
// record of a heart rate minute, 2000240 where the archive notes a deletion, 2400507
// the order of pages.
const SEEDS = COUNT > 0 ? Array.from({ length: COUNT }, (_, i) => FROM + i) : [5, 36, 60, 77, 79, 251, 2_000_240, 2_400_507]
const STEPS = 16
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

const TYPES = ['weight', 'hydration-log', 'heart-rate'] as const
const TIMES = [MONDAY, '2026-08-17T06:01:00Z', '2026-08-17T06:02:00Z', TUESDAY]
/** The start of a list filter of each day the entries are on, civil and as an instant. */
const DAYS = ['2026-08-16T22', '2026-08-17']
/** The same of two days ahead of them, so that the last archived row can be a refusal. */
const DAYS_BEFORE = ['2026-08-14T22', '2026-08-15T22', '2026-08-15', '2026-08-16']

/**
 * How often each step comes up. Google names no heart rate reading, and a sync takes none of that
 * type away, so what Google deletes there stays.
 */
const BOTH = {
  upload: 5, uploadTwo: 1, swap: 0.5, sendAgain: 1.5, phoneDeletes: 3, rebuild: 0.5, sync: 6, syncFails: 1, reconnect: 0.5,
  clockJumps: 1.5,
}
const ENTRIES = { ...BOTH, uploadUnnamed: 1, googleHas: 4, googleDeletes: 2, googleHasUnnamed: 1, googleDeletesUnnamed: 0.5 }
const HEART_RATE = { ...BOTH, googleHasUnnamed: 3, googleDeletesUnnamed: 0.5 }
type Step = keyof typeof ENTRIES | 'syncMeanwhile' | 'smallJump'

/**
 * Series from this seed on also have what only the order noted in the archive tells: corrections of a
 * few minutes, and a phone that deletes or sends something while Google is answering.
 */
const TIMED_FROM = 1_000_000
const TIMED = { syncMeanwhile: 4, smallJump: 2 }

/** The same numbers from 0 up to 1 for the same seed. */
function randomFrom(seed: number): () => number {
  let state = seed * 7919 + 13
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let ctx: ReturnType<typeof createTestDatabase>
beforeAll(() => {
  ctx = createTestDatabase()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterAll(() => {
  vi.restoreAllMocks()
  ctx.cleanup()
})

async function runSeries(seed: number): Promise<void> {
  const random = randomFrom(seed)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!
  const type = TYPES[seed % TYPES.length]!
  const timed = seed >= TIMED_FROM
  const weights = Object.entries({
    ...(type === 'heart-rate' ? HEART_RATE : ENTRIES), ...(timed ? TIMED : {}),
  }) as Array<[Step, number]>
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0)
  const nextStep = (): Step => {
    let left = random() * total
    for (const [step, weight] of weights) {
      left -= weight
      if (left < 0) return step
    }
    return weights[0]![0]
  }

  const h = openHousehold(type, `p${seed}`, ctx)
  if (timed && random() < 0.5) h.google.pageSize = 1
  // What the phone and Google hold, to know which readings may not go.
  const phone = new Map<string, Reading[]>()
  const google = new Map<string, Reading>()
  let googleUnnamed: Reading[] = []
  const sent: Array<Parameters<Household['upload']>[0]> = []
  let connectedAt = h.now()

  const reading = (): Reading => ({
    at: pick(TIMES), value: (type === 'heart-rate' ? 60 : 80_000) + Math.floor(random() * 3) * 10,
    source: random() < 0.85 ? 0 : 1,
  })
  const id = () => pick(['a', 'b', 'c'])
  const upload = (readings: Parameters<Household['upload']>[0]) => {
    h.upload(readings)
    sent.push(readings)
    for (const [recordId, r] of readings) {
      if (recordId === null) continue
      // A heart rate record is sent in parts. Any other record is one reading, and a second is a move.
      const before = type === 'heart-rate' ? phone.get(recordId) ?? [] : []
      phone.set(recordId, [...before.filter((b) => b.at !== r.at || b.source !== r.source), r])
    }
  }
  const take: Record<Step, () => void | Promise<void>> = {
    upload: () => upload([[id(), reading()]]),
    uploadTwo: () => {
      const first = reading()
      upload([['a', first], ['b', { ...reading(), source: first.source! }]])
    },
    swap: () => {
      const [a, b] = [phone.get('a')?.at(-1), phone.get('b')?.at(-1)]
      if (a && b) upload([['a', { ...a, at: b.at }], ['b', { ...b, at: a.at, source: a.source! }]])
    },
    sendAgain: () => { if (sent.length > 0) upload(pick(sent)) },
    phoneDeletes: () => {
      const recordId = id()
      h.phoneDeletes(recordId)
      phone.delete(recordId)
    },
    rebuild: () => h.expectRebuildEqualsLive(),
    sync: () => h.sync(),
    syncFails: () => h.sync(pick(DAYS)),
    reconnect: () => {
      h.reconnect()
      connectedAt = h.now()
    },
    clockJumps: () => {
      const by = pick([1, 0.3, 0.02]) * (random() < 0.5 ? 1 : -1) * DAY_MS
      // Google is not asked for a day that has yet to come.
      if (h.now() + by > Date.parse(TUESDAY) + HOUR_MS) h.moveClock(by)
    },
    syncMeanwhile: () => {
      const at = Math.floor(random() * 4)
      let requests = 0
      return h.sync(random() < 0.3 ? pick(DAYS_BEFORE) : undefined, () => {
        if (requests++ !== at) return
        take[pick(['phoneDeletes', 'phoneDeletes', 'upload', 'smallJump'] as const)]()
      })
    },
    smallJump: () => {
      const by = Math.floor(random() * 40 * 60_000)
      if (h.now() - by > Date.parse(TUESDAY) + HOUR_MS) h.moveClock(-by)
    },
    uploadUnnamed: () => upload([[null, reading()]]),
    googleHas: () => {
      const [entry, r] = [id(), reading()]
      h.googleHas(entry, r)
      google.set(entry, r)
    },
    googleDeletes: () => {
      const entry = id()
      h.googleDeletes(entry)
      google.delete(entry)
    },
    googleHasUnnamed: () => {
      const r = reading()
      h.googleHasUnnamed(r)
      googleUnnamed.push(r)
    },
    googleDeletesUnnamed: () => {
      h.googleDeletesUnnamed()
      googleUnnamed = []
    },
  }

  const steps: Step[] = []
  try {
    // One entry of each source that stays, for Google to vouch with when another looks deleted.
    h.googleHas('kept-0', { at: KEPT_AT, value: 70_000, source: 0 })
    h.googleHas('kept-1', { at: KEPT_AT, value: 70_000, source: 1 })
    for (let i = 0; i < STEPS; i++) {
      const step = nextStep()
      steps.push(step)
      await take[step]()
    }

    steps.push('sync', 'sync')
    await h.sync()
    await h.sync()
    const [windows, before] = [h.archivedWindows(), h.now()]
    await h.sync()
    // With the clock before the connection, every answer could still be of another account.
    if (before - HOUR_MS > connectedAt) {
      // Past midnight there is another day to ask for, once.
      const asked = new Set(windows)
      const again = h.archivedWindows().slice(windows.length).filter((w) => asked.has(w) || !asked.add(w))
      expect(again, 'a sync without news archives nothing again').toEqual([])
    }
    const stored = h.readings().map((r) => r.slice(0, r.lastIndexOf(' ')))
    for (const r of [...[...phone.values()].flat(), ...google.values(), ...googleUnnamed]) {
      expect(stored, 'a reading the phone or Google still has').toContain(`${r.source} ${r.at.slice(0, 16)}`)
    }
    steps.push('rebuild')
    h.expectRebuildEqualsLive()
  } catch (error) {
    // Vitest prints a cause below the error, and the diff stays on the error itself.
    throw new Error(`seed ${seed} (${type}): ${steps.join(', ')}`, { cause: error })
  }
}

describe('live and a rebuild end the same', () => {
  it(`over ${SEEDS.length} random series`, async () => {
    for (const seed of SEEDS) await runSeries(seed)
  }, 20_000 + SEEDS.length * 5_000)
})
