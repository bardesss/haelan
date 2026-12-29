import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { DERIVATION_VERSION, MAX_RANGE_DAYS, PersonQuery, createTestDatabase, seedPerson, schema } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { INTERNAL_TOOL_ERROR, buildMcpServer } from '../src/mcp/adapter.ts'
import type { McpCallObserver } from '../src/mcp/adapter.ts'
import { CATALOGUE } from '../src/mcp/catalogue.ts'

/**
 * The suite that drives the real SDK rather than calling `Tool.run` directly.
 *
 * Every other tool test asks what a tool answers. These ask what a client receives, which is a
 * different question with the SDK in the middle of it: the adapter's `content` blocks, and the
 * argument validation the adapter's own comment says it rests on. `mcp-stdio.test.ts` spawns a
 * process, but only to prove stdout carries nothing but JSON-RPC - it exchanges an `initialize`
 * and stops, so no test before this one had ever made a `tools/call` over a transport.
 *
 * In memory rather than over stdio: `InMemoryTransport.createLinkedPair()` is the SDK's own
 * fixture for exactly this, and it puts a client and a server in one process with the real
 * protocol machinery between them and no child to wait for.
 */
let fixture: TestDatabase
beforeEach(() => {
  fixture = createTestDatabase()
  seedPerson(fixture.db, 'robin', { displayName: 'Robin', timezone: 'Europe/Amsterdam' })
  fixture.db.insert(schema.sources).values({
    id: 'watch', personId: 'robin', externalId: 'watch', displayName: 'Fitbit Sense',
    kind: 'device', createdAtMs: 0,
  }).run()
})
afterEach(() => {
  vi.restoreAllMocks()
  fixture.cleanup()
})

async function connected(observe?: McpCallObserver): Promise<Client> {
  const server = buildMcpServer(new PersonQuery(fixture.db, 'robin'), observe)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'mcp-sdk-test', version: '1' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return client
}

// Takes `result.content`, not the result: the SDK types a call result as a union of the modern
// shape and a legacy `toolResult` one, so `content` comes off it as `unknown` and a parameter
// naming the field would not accept the union at all. The narrowing below is therefore real work
// rather than a cast around a type that already said this.
function textBlocks(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) throw new Error('no content array on the tool result')
  return blocks
    .filter((b): b is { type: 'text', text: string } =>
      typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'text')
    .map((b) => b.text)
}

describe('a tool result over the real protocol', () => {
  // The defect this exists for: a client that reads only `content` - which is every client written
  // before `structuredContent` existed, and the reason MCP 2025-06-18 asks for this block at all -
  // used to receive `describe_person: sources 1.` and nothing else, with the person id, the
  // timezone and every source left in a field it never looks at.
  it('carries the summary sentence and the structured content serialised, in that order', async () => {
    const client = await connected()

    const result = await client.callTool({ name: 'describe_person', arguments: {} })
    const blocks = textBlocks(result.content)

    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toBe('describe_person: sources 1.')
    expect(JSON.parse(blocks[1]!)).toEqual(result.structuredContent)

    await client.close()
  })

  it.each([
    { what: 'different devices', before: 'watch', said: true },
    { what: 'one device', before: 'other', said: false },
    { what: 'a device nobody named', before: null, said: false },
  ])('says so in the text of compare_periods for $what', async ({ before, said }) => {
    for (let day = 1; day <= 14; day += 1) {
      const source = day <= 7 ? before : 'other'
      fixture.db.insert(schema.daily).values({
        personId: 'robin', localDate: `2026-08-${String(day).padStart(2, '0')}`, metric: 'steps', agg: 'sum', source: 'merged',
        value: 8000 + day, coverage: 0.9, sourceMix: source === null ? null : JSON.stringify([{ source, hours: 20 }]),
        derivationVersion: DERIVATION_VERSION,
      }).run()
    }
    const client = await connected()
    const result = await client.callTool({
      name: 'compare_periods', arguments: { metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' },
    })
    const blocks = textBlocks(result.content)

    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatch(/^compare_periods: current 8011, /)
    const sentence = 'The two figures come mainly from different devices, which can make a difference or hide one.'
    expect(blocks[0]!.endsWith(`. ${sentence}`)).toBe(said)
    expect(blocks[0]!.includes('device')).toBe(said)
    expect((result.structuredContent as { device?: string }).device).toBe(said ? 'different' : before === null ? 'unknown' : undefined)
    await client.close()
  })

  it.each([
    ['SELECT count(*) FROM session_sets', true],
    ['select count(*) from "SESSION_SETS"', true],
    ['SELECT count(*) FROM sessions', false],
  ])('says after %s whether its sets can be added up', async (sql, said) => {
    const client = await connected()
    const result = await client.callTool({ name: 'sql_query', arguments: { sql } })
    const summary = textBlocks(result.content)[0]!
    expect(summary).toMatch(/^sql_query: columns 1, rows 1, /)
    const sentence = '`session_sets` holds the sets of every copy of a workout, the warm-ups and the sets of excluded workouts, so for '
      + 'totals and records use get_strength_sessions or get_exercise_history.'
    expect(summary.endsWith(`. ${sentence}`)).toBe(said)
    expect(summary.includes('session_sets')).toBe(said)
    await client.close()
  })

  it('answers a generic refusal for an unexpected throw, and logs the real one', async () => {
    const leak = new Error('SQLITE_CORRUPT: database disk image is malformed at /data/haelan.db')
    vi.spyOn(PersonQuery.prototype, 'describe').mockImplementation(() => { throw leak })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = await connected()
    const result = await client.callTool({ name: 'describe_person', arguments: {} })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: INTERNAL_TOOL_ERROR }])
    expect(logged).toHaveBeenCalledWith('mcp: describe_person failed', leak)
    await client.close()
  })

  it('answers and records a remark that throws as any other failure', async () => {
    const leak = new Error('SQLITE_CORRUPT: database disk image is malformed at /data/haelan.db')
    vi.spyOn(CATALOGUE.find((t) => t.name === 'compare_periods')!, 'remark').mockImplementation(() => { throw leak })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const observe = vi.fn<McpCallObserver>()
    const client = await connected(observe)
    const result = await client.callTool({
      name: 'compare_periods', arguments: { metric: 'steps', agg: 'sum', from: '2026-08-08', to: '2026-08-14' },
    })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: INTERNAL_TOOL_ERROR }])
    expect(logged).toHaveBeenCalledWith('mcp: compare_periods failed', leak)
    expect(observe.mock.calls.map(([call]) => call.outcome)).toEqual(['error'])
    await client.close()
  })

  it('puts the answer a summary cannot carry in that second block', async () => {
    const client = await connected()

    const blocks = textBlocks((await client.callTool({ name: 'describe_person', arguments: {} })).content)
    const parsed = JSON.parse(blocks[1]!) as {
      personId: string
      timezone: string
      sources: { id: string, name: { untrustedText: string | null } }[]
    }

    expect(parsed.personId).toBe('robin')
    expect(parsed.timezone).toBe('Europe/Amsterdam')
    expect(parsed.sources.map((s) => s.id)).toEqual(['watch'])
    // Free text is in this block, and that is not a hole in the untrusted rule: it arrives
    // labelled, in a field whose name says what it is, exactly as it does in structuredContent.
    // The summary sentence is the one place a bare string would have nothing around it, and the
    // block above is what the rule binds.
    expect(parsed.sources[0]!.name.untrustedText).toBe('Fitbit Sense')

    await client.close()
  })
})

/**
 * Whether a call was refused, however the SDK chose to say so.
 *
 * 1.30 converts the handler's `InvalidParams` into a tool result with `isError` set, whose text
 * begins `MCP error -32602:`; a future one could just as reasonably let it out as a JSON-RPC error
 * and reject here. Both are refusals, and pinning either would make this a test of the transport
 * rather than of the property. `detail` carries whatever came back, so a failure says what the
 * server answered instead of refusing.
 */
async function refusal(client: Client, request: Parameters<Client['callTool']>[0]): Promise<{
  refused: boolean
  detail: string
}> {
  try {
    const result = await client.callTool(request)
    return { refused: result.isError === true, detail: JSON.stringify(result.content) }
  } catch (err) {
    return { refused: true, detail: String(err) }
  }
}

describe('argument validation', () => {
  // The comment at `register` in mcp.ts says the SDK validates a call's arguments against the
  // declared inputSchema before the handler is entered, and that `Tool.run`'s bivariant signature
  // is sound only because it does. Nothing asked: every other test calls `run` directly, and the
  // stdio test only exchanges an `initialize`. A comment cannot see that line move, and the SDK is
  // an `^1.30.0` dependency under weekly Dependabot.
  it('refuses a string where the schema declares a number, without entering the tool', async () => {
    const querySeries = CATALOGUE.find((t) => t.name === 'query_series')
    if (querySeries === undefined) throw new Error('no tool named query_series')
    const run = vi.spyOn(querySeries, 'run')
    const client = await connected()

    const outcome = await refusal(client, {
      name: 'query_series',
      arguments: {
        metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-03', points: '50',
      },
    })

    expect(outcome.refused, `expected a refusal, the server answered: ${outcome.detail}`).toBe(true)
    // The half a refusal alone does not prove. A tool body that ran and then failed would also
    // produce a refusal, and it is the running that this comment's claim is about.
    expect(run).toHaveBeenCalledTimes(0)

    await client.close()
  })

  // The control. Without it the test above passes on a server that refuses everything, which is
  // not the property either - the claim is that the schema decides, not that nothing gets through.
  it('lets the same call through when points is the number the schema declares', async () => {
    const querySeries = CATALOGUE.find((t) => t.name === 'query_series')
    if (querySeries === undefined) throw new Error('no tool named query_series')
    const run = vi.spyOn(querySeries, 'run')
    const client = await connected()

    const outcome = await refusal(client, {
      name: 'query_series',
      arguments: {
        metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-03', points: 50,
      },
    })

    expect(outcome.refused, `expected an answer, the server refused with: ${outcome.detail}`).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)

    await client.close()
  })
})

/**
 * Dates, one tool per family. A malformed date used to reach date arithmetic and come back to the
 * agent as a raw RangeError, and an inverted or unbounded range ran as asked. The field schema
 * (mcp/dates.ts's LOCAL_DATE) refuses the first before the tool is entered; requireToolRange
 * refuses the other two as the first thing each ranged tool does.
 */
describe('date arguments', () => {
  const ranged: { name: string, rest: Record<string, unknown> }[] = [
    { name: 'query_series', rest: { metric: 'steps', agg: 'sum' } },
    { name: 'compare_periods', rest: { metric: 'steps', agg: 'sum' } },
    { name: 'trend', rest: { metric: 'steps', agg: 'sum' } },
    { name: 'health_review', rest: { today: '2026-08-31' } },
    { name: 'get_sleep', rest: {} },
    { name: 'search_notes', rest: {} },
    { name: 'get_events', rest: {} },
    { name: 'get_workouts', rest: { kind: 'exercise' } },
    { name: 'recovery_index', rest: {} },
    { name: 'hrv_deviation', rest: {} },
    { name: 'explain', rest: { kind: 'comparison', metric: 'steps' } },
  ]

  it.each(ranged)('$name refuses a date that is not on the calendar, naming the field, without entering the tool', async ({ name, rest }) => {
    const target = CATALOGUE.find((t) => t.name === name)
    if (target === undefined) throw new Error(`no tool named ${name}`)
    const run = vi.spyOn(target, 'run')
    const client = await connected()

    const outcome = await refusal(client, { name, arguments: { ...rest, from: '2026-02-30', to: '2026-03-31' } })

    expect(outcome.refused, `expected a refusal, the server answered: ${outcome.detail}`).toBe(true)
    expect(outcome.detail).toContain('is not a date on the calendar')
    expect(outcome.detail).toContain('from')
    expect(outcome.detail).not.toContain('RangeError')
    expect(run).toHaveBeenCalledTimes(0)
    await client.close()
  })

  it.each(ranged)('$name refuses an inverted range with a sentence naming both dates', async ({ name, rest }) => {
    const client = await connected()
    const result = await client.callTool({ name, arguments: { ...rest, from: '2026-08-31', to: '2026-08-01' } })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: "from '2026-08-31' is after to '2026-08-01'" }])
    await client.close()
  })

  it('refuses a range wider than the HTTP routes allow, naming the limit', async () => {
    const client = await connected()
    const result = await client.callTool({
      name: 'query_series', arguments: { metric: 'steps', agg: 'sum', from: '1900-01-01', to: '2100-01-01' },
    })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{
      type: 'text',
      text: `range '1900-01-01'..'2100-01-01' spans 73050 days, more than the ${MAX_RANGE_DAYS} day maximum`,
    }])
    await client.close()
  })

  const single: { name: string, args: Record<string, unknown>, field: string }[] = [
    { name: 'get_intraday', args: { metric: 'heart_rate', localDate: '2026-8-1' }, field: 'localDate' },
    { name: 'get_daily', args: { metrics: ['steps'], localDate: '2026-8-1' }, field: 'localDate' },
    { name: 'get_baselines', args: { metric: 'steps', agg: 'sum', on: '2026-8-1' }, field: 'on' },
    { name: 'describe_person', args: { today: '2026-8-1' }, field: 'today' },
    { name: 'explain', args: { kind: 'recovery', localDate: '2026-8-1' }, field: 'localDate' },
  ]

  it.each(single)('$name refuses a malformed $field without entering the tool', async ({ name, args, field }) => {
    const target = CATALOGUE.find((t) => t.name === name)
    if (target === undefined) throw new Error(`no tool named ${name}`)
    const run = vi.spyOn(target, 'run')
    const client = await connected()

    const outcome = await refusal(client, { name, arguments: args })

    expect(outcome.refused, `expected a refusal, the server answered: ${outcome.detail}`).toBe(true)
    expect(outcome.detail).toContain('must be a YYYY-MM-DD local date')
    expect(outcome.detail).toContain(field)
    expect(run).toHaveBeenCalledTimes(0)
    await client.close()
  })

  // The control: a well formed, ordered range still goes through, so the refusals above are the
  // dates deciding and not a server that refuses everything.
  it('lets a well formed range through', async () => {
    const client = await connected()
    const outcome = await refusal(client, {
      name: 'query_series', arguments: { metric: 'steps', agg: 'sum', from: '2026-08-01', to: '2026-08-31' },
    })
    expect(outcome.refused, `expected an answer, the server refused with: ${outcome.detail}`).toBe(false)
    await client.close()
  })
})
