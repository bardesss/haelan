import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { PersonQuery, createTestDatabase, seedPerson } from '@haelan/core'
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

// Nothing below writes, so one database and one session serve the whole file.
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
    expect(Buffer.byteLength(JSON.stringify(tools))).toBeLessThanOrEqual(36_000)
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeLessThanOrEqual(t.name === 'explain' ? 1_800 : 1_000)
    }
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
  for (const tool of CATALOGUE) {
    it(`${tool.name} answers what its full schema says`, async () => {
      expect(z.strictObject(tool.outputSchema).safeParse(await tool.run(alice, TOOL_INPUTS[tool.name]!)).error).toBeUndefined()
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
    expect(z.strictObject(explain.outputSchema).safeParse(await explain.run(alice, args)).error).toBeUndefined()
  })
})
