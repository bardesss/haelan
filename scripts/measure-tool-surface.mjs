// Prints what the MCP tool list costs an agent before it asks anything: per tool the characters of
// the description and of the two JSON Schemas the SDK sends, then the bytes of the whole list and
// a rough token count (bytes / 4). `apps/server/test/mcp-surface.test.ts` holds the total to its
// limit; this says which tool to shorten.
//
// Usage: node --experimental-strip-types scripts/measure-tool-surface.mjs
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { buildMcpServer } from '../apps/server/src/mcp/adapter.ts'

// Both belong to apps/server, not to the root package, so they are resolved from there.
const require = createRequire(new URL('../apps/server/package.json', import.meta.url))
const load = (id) => import(pathToFileURL(require.resolve(id)).href)
const { Client } = await load('@modelcontextprotocol/sdk/client/index.js')
const { InMemoryTransport } = await load('@modelcontextprotocol/sdk/inMemory.js')
const { PersonQuery, createTestDatabase } = await load('@haelan/core')

// An empty database is enough: listing tools reads nothing about a person.
const fixture = createTestDatabase()
try {
  const server = buildMcpServer(new PersonQuery(fixture.db, 'nobody'))
  const client = new Client({ name: 'measure-tool-surface', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const { tools } = await client.listTools()

  const size = (value) => JSON.stringify(value ?? '').length
  console.table(Object.fromEntries(tools.map((t) => [t.name, {
    description: t.description?.length ?? 0, input: size(t.inputSchema), output: size(t.outputSchema), total: size(t),
  }])))
  const bytes = Buffer.byteLength(JSON.stringify(tools))
  console.log(`${tools.length} tools, ${bytes} bytes, about ${Math.round(bytes / 4)} tokens`)
  console.log(`instructions: ${client.getInstructions()?.length ?? 0} characters`)
  await client.close()
} finally {
  fixture.cleanup()
}
