import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { DERIVATION_VERSION, PersonQuery, createTestDatabase, schema, seedPerson } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { buildMcpServer } from '../src/mcp/adapter.ts'
import { CATALOGUE } from '../src/mcp/catalogue.ts'
import { RECOVERY_ON, seedToolData, TOOL_INPUTS } from './mcp-fixtures.ts'

/**
 * What an agent is handed before it asks anything: the tool list and the server's instructions.
 *
 * Read off a real `tools/list` over the SDK rather than off CATALOGUE, because the list costs what
 * the SDK sends: the JSON Schemas it generates are most of it, and no string in this repository
 * shows their size.
 */
type Listed = Awaited<ReturnType<Client['listTools']>>['tools']

let fixture: TestDatabase
let alice: PersonQuery
let client: Client
let tools: Listed

// Nothing below writes to alice, so one database and one session serve the whole file.
beforeAll(async () => {
  fixture = createTestDatabase()
  seedPerson(fixture.db, 'alice', { timezone: 'Europe/Amsterdam' })
  seedPerson(fixture.db, 'bart', { timezone: 'Europe/Amsterdam' })
  seedToolData(fixture.db)
  alice = new PersonQuery(fixture.db, 'alice')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'mcp-surface-test', version: '1' })
  await Promise.all([buildMcpServer(alice).connect(serverTransport), client.connect(clientTransport)])
  tools = (await client.listTools()).tools
})
afterAll(async () => {
  await client.close()
  fixture.cleanup()
})

describe('the tool list', () => {
  it('stays under the size limit', () => {
    expect(Buffer.byteLength(JSON.stringify(tools))).toBeLessThanOrEqual(44_000)
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeLessThanOrEqual(t.name === 'explain' ? 1_800 : 1_000)
    }
  })

  // Without the line a schema is JSON Schema 2020-12 to a client, and these say nothing another dialect
  // reads differently: a tuple or a shared definition would be written in another way there.
  it('names no dialect, and needs none', () => {
    expect(tools.map((t) => t.name)).toEqual(CATALOGUE.map((t) => t.name))
    expect(JSON.stringify(tools)).not.toMatch(/"(\$schema|\$ref|\$defs|definitions|prefixItems|additionalItems)":/)
  })

  it('marks every tool read only, with a title', () => {
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(true)
      expect(t.title, t.name).toBeTruthy()
      expect(t.title).not.toBe(t.name)
    }
  })

  it('names every top-level output field on the wire', () => {
    for (const t of CATALOGUE) {
      const wire = tools.find((w) => w.name === t.name)!
      expect(Object.keys(wire.outputSchema!.properties!)).toEqual(Object.keys(t.outputSchema))
    }
  })
})

describe('the server instructions', () => {
  it('stay within the limit and name only tools that exist', () => {
    const text = client.getInstructions()!
    expect(text.length).toBeLessThanOrEqual(1_500)
    for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
      expect(CATALOGUE.map((t) => t.name)).toContain(name)
    }
  })
})

/**
 * The SDK checks an answer against the open schema `register` hands it, which lets anything
 * through below the top level. This is where the full schema is still held to what a tool answers.
 */
describe('the full output schemas', () => {
  // Strict at the top level only: below it zod drops a field no schema declares instead of failing,
  // so the parsed answer is compared with the answer itself.
  function expectDeclared(name: string, answer: unknown): void {
    const { outputSchema } = CATALOGUE.find((t) => t.name === name)!
    expect(z.strictObject(outputSchema).parse(answer)).toEqual(answer)
  }

  for (const tool of CATALOGUE) {
    it(`${tool.name} answers what its full schema says`, async () => {
      expectDeclared(tool.name, await tool.run(alice, TOOL_INPUTS[tool.name]!))
    })

    // The open schema a client is sent, held to a real answer: the SDK refuses one that breaks it.
    it(`${tool.name} answers through a client`, async () => {
      const result = await client.callTool({ name: tool.name, arguments: TOOL_INPUTS[tool.name]! })
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    })
  }

  // TOOL_INPUTS asks explain one kind, and each kind fills a different part of `evidence`.
  it.each([
    { kind: 'recovery', localDate: RECOVERY_ON },
    { kind: 'workout', sessionId: 'alice-run' },
    { kind: 'day', localDate: RECOVERY_ON, today: '2026-08-10' },
    { kind: 'comparison', metric: 'steps', from: '2026-08-05', to: '2026-08-08' },
  ])('explain answers what its full schema says for $kind', async (args) => {
    const explain = CATALOGUE.find((t) => t.name === 'explain')!
    expectDeclared('explain', await explain.run(alice, args))
  })

  // Alice has no birth date, so body_age answers her `enough: false` and no factors at all.
  it('body_age answers what its full schema says for somebody with a body age', async () => {
    const { db } = fixture
    seedPerson(db, 'cara')
    db.update(schema.people).set({ birthDate: '1990-01-01', sex: 'female' }).where(eq(schema.people.id, 'cara')).run()
    const row = (localDate: string, metric: string, value: number) => db.insert(schema.daily).values({
      personId: 'cara', localDate, metric, agg: 'last', source: 'merged', value, coverage: null, sourceMix: null,
      derivationVersion: DERIVATION_VERSION,
    }).run()
    row('2026-01-05', 'daily_vo2_max', 36.37)
    for (let day = 10; day <= 25; day += 1) row(`2026-01-${day}`, 'resting_heart_rate', 55)

    const bodyAge = CATALOGUE.find((t) => t.name === 'body_age')!
    const answer = await bodyAge.run(new PersonQuery(db, 'cara'), { today: '2026-02-02' }) as { enough: boolean, factors: unknown[] }
    expect(answer.enough).toBe(true)
    expect(answer.factors.length).toBeGreaterThan(0)
    expectDeclared('body_age', answer)
  })
})
