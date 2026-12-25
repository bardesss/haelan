import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, seedPerson } from '../src/testing/fixtures.ts'
import { EventStore } from '../src/store/events.ts'
import { NoteStore } from '../src/store/notes.ts'
import { MoodStore } from '../src/store/moods.ts'
import { readDayLog } from '../src/query/quickLog.ts'
import { SEED_KINDS } from '../src/api/eventKinds.ts'
import { RECOVERY_HARVEST_EVENT_KIND } from '../src/api/recoveryIndex.ts'

let test: ReturnType<typeof createTestDatabase>
let stores: { notes: NoteStore, events: EventStore, moods: MoodStore }
beforeEach(() => {
  test = createTestDatabase(); seedPerson(test.db, 'p1'); seedPerson(test.db, 'p2')
  stores = { notes: new NoteStore(test.db), events: new EventStore(test.db), moods: new MoodStore(test.db) }
})
afterEach(() => test.cleanup())
const noon = (date: string) => Date.parse(`${date}T10:00:00Z`)

describe('readDayLog', () => {
  it('reads the seed chips, no mood, no counts and no note on an empty day', () => {
    expect(readDayLog(stores, { id: 'p1', quickLogPresets: null }, '2026-09-20', '2026-09-22'))
      .toEqual({ presets: [...SEED_KINDS], mood: null, counts: {}, note: null, today: '2026-09-22' })
  })
  it('counts the day’s events per kind by local start date, and reads its mood and note', () => {
    stores.events.add({ personId: 'p1', kind: 'caffeine', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'caffeine', startedAtMs: noon('2026-09-20') + 3_600_000, startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'sauna', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'caffeine', startedAtMs: noon('2026-09-21'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p2', kind: 'caffeine', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.moods.put({ personId: 'p1', localDate: '2026-09-20', score: 4, nowMs: 1 })
    stores.notes.put({ personId: 'p1', localDate: '2026-09-20', body: 'late dinner', nowMs: 1 })
    expect(readDayLog(stores, { id: 'p1', quickLogPresets: ['caffeine'] }, '2026-09-20', '2026-09-20'))
      .toEqual({ presets: ['caffeine'], mood: 4, counts: { caffeine: 2, sauna: 1 }, note: 'late dinner', today: '2026-09-20' })
  })
  it('counts an event under the preset whose name matches it ignoring case, and keeps its own spelling otherwise', () => {
    stores.events.add({ personId: 'p1', kind: 'sauna', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'SAUNA', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'Sauna', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'Cold plunge', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    expect(readDayLog(stores, { id: 'p1', quickLogPresets: ['Sauna', 'caffeine'] }, '2026-09-20', '2026-09-20').counts)
      .toEqual({ Sauna: 3, 'Cold plunge': 1 })
  })
  it('counts chips named constructor and __proto__', () => {
    const kinds = ['constructor', '__proto__']
    for (const kind of [...kinds, ...kinds]) {
      stores.events.add({ personId: 'p1', kind, startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    }
    const log = readDayLog(stores, { id: 'p1', quickLogPresets: kinds }, '2026-09-20', '2026-09-20')
    expect(new Map(Object.entries(log.counts))).toEqual(new Map([['constructor', 2], ['__proto__', 2]]))
  })
  it('leaves out a harvested Google recovery score, which nobody logged, and keeps the row', () => {
    stores.events.add({ personId: 'p1', kind: RECOVERY_HARVEST_EVENT_KIND, value: 52, startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    stores.events.add({ personId: 'p1', kind: 'sauna', startedAtMs: noon('2026-09-20'), startedAtOffsetMinutes: 120 })
    expect(readDayLog(stores, { id: 'p1', quickLogPresets: null }, '2026-09-20', '2026-09-20').counts).toEqual({ sauna: 1 })
    expect(stores.events.listFor('p1', '2026-09-20', '2026-09-20')).toHaveLength(2)
  })
})
