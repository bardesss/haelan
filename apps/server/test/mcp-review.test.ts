import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import {
  ConfigError, ConnectorWorkouts, DERIVATION_VERSION, PersonQuery, SourceRegistry, createTestDatabase, metricSpec, schema, seedPerson,
  sessionTarget, shiftLocalDate,
} from '@haelan/core'
import type { HealthReview, TestDatabase } from '@haelan/core'
import { buildMcpServer } from '../src/mcp/adapter.ts'
import { CATALOGUE } from '../src/mcp/catalogue.ts'
import { INSTRUCTIONS } from '../src/mcp/instructions.ts'

// Synthetic days only.
const TODAY = '2026-06-30'
const FIRST = '2024-06-01'

let fixture: TestDatabase
beforeEach(() => {
  fixture = createTestDatabase()
  seedPerson(fixture.db, 'robin', { timezone: 'Europe/Amsterdam' })
  for (const id of ['watch', 'other']) {
    fixture.db.insert(schema.sources).values({ id, personId: 'robin', externalId: id, displayName: id, kind: 'device', createdAtMs: 0 }).run()
  }
})
afterEach(() => fixture.cleanup())

interface SeedOptions { from?: string, skip?: (date: string) => boolean, source?: (date: string) => string | null, basis?: (date: string) => string | null }

/** A value for every day since `from`, swinging a little, with the device behind the day. */
function seed(metric: string, valueAt: (day: number, date: string) => number, o: SeedOptions = {}): void {
  const rows: (typeof schema.daily.$inferInsert)[] = []
  let day = 0
  for (let date = o.from ?? FIRST; date <= TODAY; date = shiftLocalDate(date, 1)) {
    const source = o.source === undefined ? 'watch' : o.source(date)
    if (o.skip?.(date) !== true) rows.push({
      personId: 'robin', localDate: date, metric, agg: metricSpec(metric)!.aggs[0]!, source: 'merged',
      value: valueAt(day, date), coverage: 1, sourceMix: source === null ? null : JSON.stringify([{ source, hours: 20 }]),
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null, basis: o.basis?.(date) ?? null,
    })
    day += 1
  }
  for (let i = 0; i < rows.length; i += 200) fixture.db.insert(schema.daily).values(rows.slice(i, i + 200)).run()
}

/** Two years of every figure in the review. */
function seedEverything(): void {
  const centres: Record<string, number> = {
    sleep_asleep_minutes: 420, sleep_deep_minutes: 80, sleep_rem_minutes: 95, sleep_efficiency: 90, sleep_bedtime_minutes: 1400,
    resting_heart_rate: 56, daily_hrv: 45, steps: 8000, active_minutes_light: 20, active_minutes_moderate: 10, active_minutes_vigorous: 6,
    time_in_heart_rate_zone_vigorous_minutes: 9, time_in_heart_rate_zone_peak_minutes: 3, daily_vo2_max: 43, weight: 82_000, body_fat: 21,
    respiratory_rate: 14, daily_spo2: 96, sleep_temperature: 34,
  }
  Object.entries(centres).forEach(([metric, centre], i) => {
    seed(metric, (day) => centre * (1 + 0.04 * Math.sin(day * 0.37 + i)))
  })
}

const DEVICE_SENTENCE = 'Where `device` is `different`, the two figures come mainly from different devices, which can make a difference or hide one.'
const NOTHING_SENTENCE = 'Nothing that counts for these figures was measured in either period, which is not the same as no change.'

const tool = () => CATALOGUE.find((t) => t.name === 'health_review')!
const MONTH = { from: '2026-05-31', to: '2026-06-29', today: TODAY }
const review = (args: Record<string, unknown> = {}): HealthReview =>
  tool().run(new PersonQuery(fixture.db, 'robin'), { ...MONTH, ...args }) as unknown as HealthReview

async function textOf(args: Record<string, unknown>): Promise<string> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'mcp-review-test', version: '1' })
  await Promise.all([buildMcpServer(new PersonQuery(fixture.db, 'robin')).connect(serverTransport), client.connect(clientTransport)])
  const result = await client.callTool({ name: 'health_review', arguments: args })
  await client.close()
  return (result.content as { text: string }[])[0]!.text
}

describe('health_review', () => {
  it('gives the plain number of workouts where a rate a week is refused, and in no other entry', () => {
    seed('steps', () => 8000, { skip: (date) => Number(date.slice(8)) % 2 === 0 })
    for (const localDate of ['2026-05-10', '2026-06-02', '2026-06-03']) {
      const startMs = Date.parse(`${localDate}T07:00:00Z`)
      fixture.db.insert(schema.sessions).values({
        id: localDate, personId: 'robin', sourceId: 'watch', kind: 'exercise', externalId: localDate, startMs, startOffsetMinutes: 0,
        endMs: startMs + 1_800_000, endOffsetMinutes: 0, localDate, rawPayloadId: null, attrs: JSON.stringify({ exerciseType: 'RUNNING' }),
      }).run()
    }
    const { notEnough } = z.strictObject(tool().outputSchema).parse(review()) as unknown as HealthReview
    expect(notEnough.map(({ metric, workouts }) => [metric, workouts])).toEqual([['steps', undefined], ['workouts_per_week', [2, 1]]])
    // Nothing was recorded before the first day of steps, which is not the same as no workouts.
    const early = z.strictObject(tool().outputSchema).parse(review({ againstFrom: '2024-01-01', againstTo: '2024-01-31' })) as unknown as HealthReview
    expect(early.notEnough.find((f) => f.metric === 'workouts_per_week')!.workouts).toEqual([2, null])
  })

  it('answers what core answers, as its full schema says, down to the last field', () => {
    seed('steps', (day) => 8000 + 400 * Math.sin(day), { source: (date) => (date < MONTH.from ? 'other' : 'watch') })
    seed('daily_vo2_max', () => 43, { from: MONTH.from })
    seed('weight', (day) => 82_000 + 200 * Math.sin(day), { skip: (date) => date > '2026-05-04' && date < '2026-06-08' })
    seed('time_in_heart_rate_zone_peak_minutes', (day) => 9 + 2 * Math.sin(day), { basis: (date) => (date > '2026-06-20' ? 'zone_formula' : null) })
    const answer = review()
    // The one field core leaves to the tool is null for somebody whose apps sent no sets.
    expect(answer).toEqual({ ...new PersonQuery(fixture.db, 'robin').healthReview({ ...MONTH, against: { kind: 'before' } }), strength: null })
    // Every optional field is in it, so the schema below is held to each.
    for (const field of ['"device":"different"', '"since":"2026-06-08"', '"estimatedDays":[9,0]']) expect(JSON.stringify(answer)).toContain(field)
    expect(answer.notEnough).toEqual([{ area: 'fitness', metric: 'daily_vo2_max', reason: 'few-readings', days: [30, 0] }])
    expect(z.strictObject(tool().outputSchema).parse(answer)).toEqual(answer)
  })

  it('answers a year with every figure in under 4,000 characters', () => {
    seedEverything()
    const answer = review({ from: '2026-01-01', to: TODAY, against: 'year_earlier' })
    const figures = [...answer.improved, ...answer.worsened, ...answer.changed, ...answer.unclear, ...answer.same]
    expect(figures.length + answer.notEnough.length).toBeGreaterThanOrEqual(16)
    expect(answer.against).toEqual({ from: '2025-01-01', to: '2025-06-30' })
    expect(JSON.stringify(answer).length).toBeLessThan(4_000)
    expect(z.strictObject(tool().outputSchema).parse(answer)).toEqual(answer)
  })

  it('says how many workouts have sets and which tool reads them, for the asked period alone', async () => {
    const send = (date: string, exercises = [{ name: 'swing', sets: [{ set: 1, kg: 24, reps: 10 }] }]) =>
      new ConnectorWorkouts(fixture.db, new SourceRegistry(fixture.db)).write({
        personId: 'robin', sourceName: 'openGym', nowMs: 0, workouts: [{
          id: date, startedAt: `${date}T18:00:00+02:00`, endedAt: `${date}T19:00:00+02:00`, exercises,
        }],
      })
    const strength = () => (review() as unknown as { strength: unknown }).strength
    // One without sets, and one in the period it is set against.
    send('2026-06-10', [])
    send('2026-05-10')
    expect(strength()).toBeNull()
    send('2026-06-12')
    expect(strength()).toEqual({ workouts: 1, readWith: 'get_strength_sessions' })
    expect(CATALOGUE.map((t) => t.name)).toContain('get_strength_sessions')
    expect(z.strictObject(tool().outputSchema).parse(review())).toEqual(review())
    expect(await textOf(MONTH)).toContain('strength.workouts 1')

    // As in every other count, one the person took out does not count.
    const { id } = fixture.db.select().from(schema.sessions).all().find((row) => row.localDate === '2026-06-12')!
    fixture.db.insert(schema.overrides).values({
      id: 'out', personId: 'robin', scope: 'session', targetKey: sessionTarget(id), action: 'exclude', reason: 'wrong', createdAtMs: 0,
    }).run()
    expect(strength()).toBeNull()
  })

  it('answers only the areas asked for', () => {
    seedEverything()
    const answer = review({ areas: ['body'] })
    expect([...answer.improved, ...answer.worsened, ...answer.changed, ...answer.unclear, ...answer.same].map((f) => f.metric).sort())
      .toEqual(['body_fat', 'weight'])
  })

  it('sets the period against one of its own choice', () => {
    seed('steps', (day) => 8000 + 400 * Math.sin(day))
    expect(review({ againstFrom: '2026-01-01', againstTo: '2026-01-20' }).against).toEqual({ from: '2026-01-01', to: '2026-01-20' })
  })

  it.each([
    ['one end only', { againstFrom: '2026-01-01' }, 'againstFrom and againstTo go together'],
    ['both ways at once', { against: 'before', againstFrom: '2026-01-01', againstTo: '2026-01-02' }, 'give against, or a period of your own, not both'],
    ['an overlap', { againstFrom: '2026-05-01', againstTo: MONTH.from }, 'has to end before the asked one starts'],
    ['an inverted period', { from: '2026-06-02', to: '2026-06-01' }, "from '2026-06-02' is after to '2026-06-01'"],
    ['a period too long', { from: '1900-01-01' }, 'more than the 3660 day maximum'],
  ])('refuses %s', (_, args, message) => {
    expect(() => review(args)).toThrow(ConfigError)
    expect(() => review(args)).toThrow(message)
  })

  it('counts the lists in its text, and names no figure', async () => {
    seedEverything()
    const text = await textOf(MONTH)
    expect(text).toMatch(/^health_review: period\.from 2026-05-31, period\.to 2026-06-29, against\.from 2026-05-01, against\.to 2026-05-30, improved \d+, worsened \d+, changed \d+, unclear \d+, same \d+, notEnough \d+\.$/)
  })

  it('says once in its text that another device was behind a figure', async () => {
    const source = (date: string) => (date < MONTH.from ? 'other' : 'watch')
    seed('steps', (day) => 8000 + 400 * Math.sin(day), { source })
    seed('daily_hrv', (day) => 45 + 4 * Math.sin(day), { source })
    const text = await textOf(MONTH)
    expect(text.split(DEVICE_SENTENCE)).toHaveLength(2)
    expect(text.endsWith(DEVICE_SENTENCE)).toBe(true)
  })

  it('says so whichever list the figure is in', () => {
    seed('daily_hrv', (day) => 45 + 4 * Math.sin(day), { source: (date) => (date < MONTH.from ? 'other' : 'watch') })
    const { same, ...rest } = review()
    expect(same).toHaveLength(1)
    for (const list of ['improved', 'worsened', 'changed', 'unclear', 'same']) {
      expect(tool().remark!({ ...rest, same: [], [list]: same }, MONTH), list).toBe(DEVICE_SENTENCE)
    }
  })

  it('stays silent about a device the data does not name', async () => {
    seed('daily_hrv', (day) => 45 + 4 * Math.sin(day), { source: () => null })
    expect(review().same).toMatchObject([{ metric: 'daily_hrv', device: 'unknown' }])
    expect(await textOf(MONTH)).toMatch(/notEnough 0\.$/)
  })

  it.each([
    ['nobody measured anything', () => {}, {}],
    ['only another area was measured', () => { seed('steps', () => 8000) }, { areas: ['sleep'] }],
    ['only today was measured, which is not over', () => { seed('steps', () => 8000, { from: TODAY }) }, { from: TODAY, to: TODAY }],
  ])('says that empty lists are not no change when %s', async (_, seeded, args) => {
    seeded()
    const text = await textOf({ ...MONTH, ...args })
    expect(text).toContain('improved 0, worsened 0, changed 0, unclear 0, same 0, notEnough 0. ')
    expect(text.endsWith(NOTHING_SENTENCE)).toBe(true)
  })

  it('does not say so when a figure has too few days', async () => {
    seed('daily_hrv', () => 45, { from: '2026-06-20' })
    expect(await textOf(MONTH)).toMatch(/same 0, notEnough 1\.$/)
  })

  it('refuses an empty list of areas', async () => {
    expect(await textOf({ ...MONTH, areas: [] })).toContain('areas')
    expect(z.object(tool().inputSchema).safeParse({ ...MONTH, areas: [] }).success).toBe(false)
  })

  // An agent sees the description and not the output fields' own texts.
  it('says in its description what an agent has to know to read the answer', () => {
    const { description } = tool()
    for (const word of [
      '`improved`, `worsened` and `changed` (no better side, as weight) differ by more than ordinary swings',
      '`unclear` can\'t be told yet, `notEnough` lacks data: neither is "no change"', '`same` does not stand out, which is no proof either',
      'by a point or more', '`_per_week` is a daily mean times 7', 'include light ones', 'don\'t make a verdict out of the counts', '`size`', 'day-to-day spreads',
      'by chance', 'slow swing over weeks', 'recovery index', 'body age', '`against: year_earlier`', '`againstFrom`', '`againstTo`',
      'at the period\'s end', 'leaves today out', '`estimatedDays`', 'never a cause', 'overall',
    ]) expect(description.toLowerCase()).toContain(word.toLowerCase())
  })

  it('is where the server instructions start', () => {
    expect(INSTRUCTIONS).toContain('start with `health_review`')
    expect(INSTRUCTIONS).toContain('`unclear`')
    expect(INSTRUCTIONS).toContain('by chance')
  })
})
