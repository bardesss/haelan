import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'

/**
 * pnpm-workspace.yaml gives @fastify/static a newer glob than it asks for. haelan never takes the one
 * path that calls it (static.ts), so nothing else would notice if the two stopped fitting.
 */
let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'haelan-static-glob-'))
  mkdirSync(join(root, 'assets', 'deep'), { recursive: true })
  for (const file of ['index.html', 'assets/app.js', 'assets/deep/a b.css', 'assets/left-out.map', '.hidden']) writeFileSync(join(root, file), file)
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

it('@fastify/static lists the files of a directory with the glob it is given', async () => {
  const app = Fastify()
  await app.register(fastifyStatic, { root, wildcard: false, serveDotFiles: false, globIgnore: ['**/*.map'] })
  const status = async (url: string): Promise<number> => (await app.inject({ method: 'GET', url })).statusCode
  expect((await app.inject('/assets/app.js')).body).toBe('assets/app.js')
  expect(await status('/')).toBe(200)
  expect(await status('/assets/deep/a%20b.css')).toBe(200)
  expect(await status('/assets/left-out.map')).toBe(404)
  expect(await status('/.hidden')).toBe(404)
  await app.close()
})
