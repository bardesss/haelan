import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withServer } from './harness.ts'
import type { Harness } from './harness.ts'

// The app's Logbook is parsed from these bodies in its own tests, as the dashboard's are from
// android-glance-fixture.test.ts's: written by the real routes for a made-up person, and compared
// here as text. After a deliberate change rerun with UPDATE_ANDROID_FIXTURES=1 and commit both sides.
const FIXTURES = fileURLToPath(new URL('../../android/app/src/test/resources/logbook/', import.meta.url))
const UPDATE = process.env.UPDATE_ANDROID_FIXTURES === '1'

function matchesFixture(name: string, body: unknown): void {
  const text = `${JSON.stringify(body)}\n`
  const path = `${FIXTURES}${name}`
  if (UPDATE) {
    mkdirSync(FIXTURES, { recursive: true })
    writeFileSync(path, text)
    return
  }
  expect(readFileSync(path, 'utf8') === text, `${name} differs from what the server sends; rerun with UPDATE_ANDROID_FIXTURES=1`).toBe(true)
}

let harness: Harness | null = null
afterEach(async () => { await harness?.cleanup(); harness = null })

// 08:58Z is 10:58 in Europe/Amsterdam, every harness person's zone.
const NOW = Date.parse('2026-09-06T08:58:00Z')
const DAY_MS = 86_400_000

const dateBefore = (days: number): string => new Date(Date.parse('2026-09-06T00:00:00Z') - days * DAY_MS).toISOString().slice(0, 10)

async function person() {
  const h = await withServer()
  harness = h
  h.clock.nowMs = NOW
  const token = await h.signIn()
  const get = async (path: string) => {
    const reply = await h.app.inject({ method: 'GET', url: `/api/v1/p/p1/${path}`, headers: { authorization: `Bearer ${token}` } })
    expect(reply.statusCode, path).toBe(200)
    return reply.json()
  }
  const { moods, notes, events } = h.app.haelan.instance
  return {
    get,
    mood: (daysAgo: number, score: number) => moods.put({ personId: 'p1', localDate: dateBefore(daysAgo), score, nowMs: NOW }),
    note: (daysAgo: number, body: string) => notes.put({ personId: 'p1', localDate: dateBefore(daysAgo), body, nowMs: NOW }),
    event: (kind: string, daysAgo: number, lastedDays = 0) => events.add({
      personId: 'p1', kind, startedAtMs: NOW - daysAgo * DAY_MS, startedAtOffsetMinutes: 120,
      ...(lastedDays === 0 ? {} : { endedAtMs: NOW - (daysAgo - lastedDays) * DAY_MS, endedAtOffsetMinutes: 120 }),
    }),
  }
}

describe('the Android logbook fixtures', () => {
  it('somebody who logs most days, with a trip that began before these weeks', async () => {
    const { get, mood, note, event } = await person()
    for (let i = 0; i < 70; i += 1) {
      if (i % 9 !== 4) mood(i, i % 7 === 3 ? 2 : i % 4 === 1 ? 3 : 4)
      if (i % 9 !== 4) event('caffeine', i)
      if (i !== 0 && i % 7 < 5 && i % 9 !== 4) event('caffeine', i)
      if (i % 7 === 1) event('alcohol', i)
    }
    event('sauna', 10)
    event('travel', 30, 6)
    note(1, 'Birthday at the lake.')
    const overview = await get('logbook/overview')
    // An event's id is new on every run.
    overview.spans.forEach((span: { id: string }, i: number) => { span.id = `span-${i}` })
    matchesFixture('overview.json', overview)
    matchesFixture('today.json', await get(`quick-log/day/${dateBefore(0)}`))
    matchesFixture('yesterday.json', await get(`quick-log/day/${dateBefore(1)}`))
  })

  it('somebody who logged only long ago', async () => {
    const { get, mood, event } = await person()
    mood(60, 4)
    event('caffeine', 40)
    matchesFixture('quiet-overview.json', await get('logbook/overview'))
  })

  it('somebody who only wrote notes', async () => {
    const { get, note } = await person()
    note(1, 'Birthday at the lake.')
    note(3, 'Slept in.')
    matchesFixture('notes-overview.json', await get('logbook/overview'))
  })

  it('somebody who never logged anything', async () => {
    const { get } = await person()
    matchesFixture('empty-overview.json', await get('logbook/overview'))
    matchesFixture('empty-today.json', await get(`quick-log/day/${dateBefore(0)}`))
  })
})
