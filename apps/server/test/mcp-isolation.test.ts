import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { z } from 'zod'
import {
  DERIVATION_VERSION, PersonQuery, SourceGroupStore, createTestDatabase, schema, seedPerson, ConfigError,
} from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { CATALOGUE } from '../src/mcp/catalogue.ts'
import { defineTool } from '../src/mcp/contract.ts'
import type { Tool } from '../src/mcp/contract.ts'
import {
  ALICE_FINGERPRINTS, BART_LAST_STEPS, BART_TEXT_FINGERPRINTS, BART_NUMBER_FINGERPRINTS, EXTRA_INPUTS, TOOL_INPUTS,
  seedToolData, numberLeak,
} from './mcp-fixtures.ts'

/**
 * This is the file that proves M4a-2's security property: every tool in CATALOGUE, called with a
 * PersonQuery bound to one person, never answers with a second person's data.
 *
 * It is driven from CATALOGUE rather than a hand-written list of tool names, so a tool added
 * later is covered without anyone remembering to add it here. See TOOL_INPUTS in mcp-fixtures.ts
 * for what happens to a tool CATALOGUE grows that this file was never told how to call.
 *
 * `sql_query` in M4b inherits exactly the binding this file tests: PersonQuery binds a person in
 * its constructor and the module-level readers behind it are deliberately unexported, so a tool
 * (or a query) that forgets a WHERE clause cannot leak another member's data. This file is what
 * makes that a fact about the tool surface rather than a claim about PersonQuery alone.
 */

/**
 * Seeds alice and bart with bare person rows, then hands off to `seedToolData` in
 * mcp-fixtures.ts for everything else the five tool families in CATALOGUE read — the sources, the
 * daily rows, the sample, the four sessions, the two notes and the two events.
 */
function seedTwoPeople(db: TestDatabase['db']): void {
  seedPerson(db, 'alice')
  seedPerson(db, 'bart')
  seedToolData(db)
}

let test: TestDatabase
let alice: PersonQuery
beforeEach(() => {
  test = createTestDatabase()
  seedTwoPeople(test.db)
  alice = new PersonQuery(test.db, 'alice')
})
afterEach(() => test.cleanup())

async function expectNothingOfBart(t: Tool, input: Record<string, unknown>): Promise<void> {
  const json = JSON.stringify(await t.run(alice, input))
  for (const fingerprint of BART_TEXT_FINGERPRINTS) {
    expect(json).not.toContain(fingerprint)
  }
  for (const fingerprint of BART_NUMBER_FINGERPRINTS) {
    expect(numberLeak(json, fingerprint)).toBeNull()
  }
}

describe('every tool, bound to one person, proved against a second', () => {
  for (const t of CATALOGUE) {
    it(`${t.name} never answers with another person's data`, async () => {
      const input = TOOL_INPUTS[t.name]
      if (input === undefined) {
        throw new Error(
          `no representative input for tool '${t.name}' in TOOL_INPUTS in mcp-fixtures.ts — `
          + "add one rather than letting a tool go uncovered by this file's guarantee",
        )
      }

      await expectNothingOfBart(t, input)
    })
  }

  for (const [name, input, answer, seed] of EXTRA_INPUTS) {
    it(`${name} never answers with another person's data, asked ${JSON.stringify(input)}`, async () => {
      seed?.(test.db)
      const t = CATALOGUE.find((tool) => tool.name === name)!
      await expectNothingOfBart(t, input)
      expect(await t.run(alice, input)).toMatchObject(answer)
    })
  }

  // Two people with the same metrics differ only in their dates.
  it('list_metrics gives the days of this person alone', async () => {
    const json = JSON.stringify(await CATALOGUE.find((t) => t.name === 'list_metrics')!.run(alice, {}))
    expect(json).toContain('2026-08-08')
    expect(json).not.toContain(BART_LAST_STEPS)
  })

  it('says whether another device supplied a period by her own rows of devices, whatever bart made of his', async () => {
    for (const person of ['alice', 'bart']) {
      for (const [id, displayName] of [['google', 'Google Pixel Watch 4'], ['phone', 'Pixel Watch 4'], ['sense', 'Fitbit Sense']] as const) {
        test.db.insert(schema.sources).values({
          id: `${person}-${id}`, personId: person, externalId: id, displayName, kind: 'device', createdAtMs: 0,
        }).run()
      }
      // The Sense for a week, then the watch by way of Google, then by way of the phone.
      for (let day = 1; day <= 21; day += 1) {
        const source = `${person}-${day <= 7 ? 'sense' : day <= 14 ? 'google' : 'phone'}`
        test.db.insert(schema.daily).values({
          personId: person, localDate: `2025-06-${String(day).padStart(2, '0')}`, metric: 'steps', agg: 'sum', source: 'merged',
          value: 1000 + day, coverage: 0.9, sourceMix: JSON.stringify([{ source, hours: 20 }]), derivationVersion: DERIVATION_VERSION,
        }).run()
      }
    }
    const groups = new SourceGroupStore(test.db)
    groups.join({ personId: 'bart', sourceId: 'bart-google', joinedId: 'bart-sense', nowMs: 1 })
    groups.setName({ personId: 'bart', sourceId: 'bart-google', name: 'bart-watch-name', nowMs: 1 })
    groups.takeOut({ personId: 'bart', sourceId: 'bart-phone', nowMs: 1 })

    const week = (from: string, to: string) => ({ metric: 'steps', agg: 'sum', from, to })
    for (const [name, input] of [['compare_periods', {}], ['explain', { kind: 'comparison' }]] as const) {
      const run = async (from: string, to: string) =>
        JSON.stringify(await CATALOGUE.find((t) => t.name === name)!.run(alice, { ...week(from, to), ...input }))
      const other = await run('2025-06-08', '2025-06-14')
      expect(other).toContain('"device":"different"')
      expect(other).not.toContain('bart')
      expect(await run('2025-06-15', '2025-06-21')).not.toContain('"device"')
    }
  })

  // The suite's own floor. Without this, a PersonQuery bound to nobody's rows would answer
  // thirteen empty results, contain none of bart's fingerprints, and pass - which is the one way
  // this file could be green and worthless.
  it("answers with alice's own data, so the absence of bart's means something", async () => {
    const missing: string[] = []
    for (const [name, fingerprint] of Object.entries(ALICE_FINGERPRINTS)) {
      const t = CATALOGUE.find((tool) => tool.name === name)
      if (t === undefined) throw new Error(`no tool named ${name}`)
      // This is where a dropped `await` on the catalogue loop above would actually be caught.
      // Every assertion up there checks for bart's data being absent, and an un-awaited Promise
      // serialises to '{}', which satisfies every one of them — nothing that only checks for
      // absence can catch that. Asserting alice's own data is present is the one check a bare
      // '{}' fails, so this case is the real guard, not the one below it. It only bites once a
      // catalogue tool actually answers asynchronously, which `sql_query` does from Task 4 - until
      // then every `run` here is synchronous and this loop would pass with or without the await.
      const result = await t.run(alice, TOOL_INPUTS[name]!)
      const json = JSON.stringify(result)
      // A plain substring check here would be the mirror image of the bug master's numberLeak
      // fixes: this is an assertion that a number IS present, so a coincidental match inside a
      // generated hex id would make '1200' or '58' pass even if alice's real value never
      // appeared. Route the numeric fingerprints through the same boundary-anchored matcher,
      // inverted, so this proves the number is really alice's value rather than hex noise.
      const found = /^\d+$/.test(fingerprint) ? numberLeak(json, fingerprint) !== null : json.includes(fingerprint)
      if (!found) {
        missing.push(`${name} did not answer with ${fingerprint}: ${json.slice(0, 300)}`)
      }
    }
    expect(missing).toEqual([])
  })

  // Guards the matcher rather than the tools, the way the fingerprints themselves guard the
  // binding: a matcher relaxed back to includes() would resume reporting leaks that never
  // happened, and a matcher too strict to see a real one would report nothing ever again. The
  // first two cases below are answers that failed CI, on commits that leaked nothing.
  it('reads a leaked number without reading the digits inside a generated id', () => {
    const innocent = '{"notes":[{"id":"1162ccd1-58d0-453f-9599-17671dc0c77c",'
      + '"body":{"untrustedText":"alice-note-sentinel"}}]}'
    expect(innocent).toContain('176')
    expect(numberLeak(innocent, '176')).toBeNull()
    // The second one that did: a whole group of the id, so boundaries alone let it through. Written
    // as it was, inside a JSON string of its own.
    const group = JSON.stringify({ text: '{"events":[{"id":"79f00e13-8800-4943-b53a-346bdc8df43a","value":null}]}' })
    expect(numberLeak(group, '8800')).toBeNull()
    expect(numberLeak(group.replace('null', '8800'), '8800')).not.toBeNull()

    // Every JSON position a leaked number can occupy still reads as the leak it is.
    expect(numberLeak('{"heightCm":176}', '176')).not.toBeNull()
    expect(numberLeak('{"v":[176,2]}', '176')).not.toBeNull()
    expect(numberLeak('{"v":"176"}', '176')).not.toBeNull()
    expect(numberLeak('{"v":176.0}', '176')).not.toBeNull()
    expect(numberLeak('{"steps":8800}', '8800')).not.toBeNull()

    // A longer number that merely contains it is a different number, not bart's.
    expect(numberLeak('{"v":21760}', '176')).toBeNull()
  })

  // The catalogue loop above only ever hands a tool one of alice's own ids, which proves what a
  // tool bound to alice answers, never what it refuses. `get_workout` takes a sessionId as a bare
  // string argument rather than something a query narrows by, and ids appear in other tools'
  // output (get_workouts lists them) — a model that has seen bart's session id from somewhere
  // else in a shared household and hands it back is the single most plausible route into another
  // member's data on this surface. This is the file whose job is to make that refusal visible
  // rather than assumed.
  it("get_workout refuses bart's session id under alice's binding, rather than answering with it", async () => {
    const getWorkout = CATALOGUE.find((t) => t.name === 'get_workout')
    if (getWorkout === undefined) throw new Error('no tool named get_workout')

    let caught: unknown
    try {
      await getWorkout.run(alice, { sessionId: 'bart-run' })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(ConfigError)
    // The refusal is allowed to echo the id alice herself supplied — she already had it — but
    // must carry nothing else that identifies bart: not his source, not his other session, not
    // either sentinel, not either of his numbers.
    const detail = (caught as ConfigError).detail
    for (const fingerprint of ['bart-watch', 'bart-night', 'bart-note-sentinel', 'bart-event-sentinel', '8800', '176']) {
      expect(detail).not.toContain(fingerprint)
    }
  })

  it("get_exercise_history finds nothing under the id of bart's exercise", async () => {
    const history = CATALOGUE.find((t) => t.name === 'get_exercise_history')!
    const range = { from: '2026-08-01', to: '2026-08-31' }
    const idFor = async (personId: string) => (
      await history.run(new PersonQuery(test.db, personId), { ...range, exercise: 'swing' }) as { matches: { exerciseId: string }[] }
    ).matches[0]!.exerciseId
    expect(await history.run(alice, { ...range, exerciseId: await idFor('alice') })).toMatchObject({ matches: [{}], history: [{}] })
    expect(await history.run(alice, { ...range, exerciseId: await idFor('bart') })).toEqual({ matches: [], history: [], best: null, otherMatches: 0 })
  })

  // Not a guard on the loop above: nothing can guard a false *pass* by checking for absence,
  // which is all the loop's fingerprint assertions do. This documents the hazard itself, so the
  // next person to touch this file can see why every `run` here is awaited.
  it('serialises an un-awaited tool result to nothing, which is why every call above is awaited', async () => {
    const asyncTool = defineTool({
      name: 'promise_probe',
      title: 'Promise probe',
      description: 'test only; never registered in CATALOGUE',
      inputSchema: {},
      outputSchema: { leaked: z.string() },
      run: async () => ({ leaked: 'bart-note-sentinel' }),
    })
    // The failure mode, made visible: un-awaited, a leak of bart's own sentinel passes every
    // fingerprint check in this file, because there is nothing in '{}' to find.
    expect(JSON.stringify(asyncTool.run(alice, {}))).toBe('{}')
    // Awaited, the leak is visible - which is the only reason the assertions above mean anything.
    expect(JSON.stringify(await asyncTool.run(alice, {}))).toContain('bart-note-sentinel')
  })
})
