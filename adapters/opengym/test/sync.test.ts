import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withServer } from '../../../apps/server/test/harness.ts'
import type { Harness } from '../../../apps/server/test/harness.ts'
import { readConfig } from '../src/config.ts'
import { RefusedTokenError } from '../src/http.ts'
import type { Fetch } from '../src/http.ts'
import { Sync } from '../src/sync.ts'

/** The adapter between a made up openGym and the real server of Haelan, whose answers are its own. */

const NOW = Date.parse('2026-12-28T21:00:00+01:00')
const DAY = 86_400_000
const OPENGYM = 'http://opengym.test', HAELAN = 'http://haelan.test'

const workout = (id: string, daysAgo: number, w = 80, more: Record<string, unknown> = {}) => {
  const start = NOW - daysAgo * DAY - 7_200_000
  return { id, start, end: start + 3_600_000, tz: 'Europe/Amsterdam', name: 'Push', entries: [{ id: '0025', sets: [{ w, r: 5, done: true }] }], ...more }
}

let h: Harness
let dataDir: string
let secret: string
let lines: string[]
let requests: string[]
let rebuilding: boolean
let gym: { status: number, user: string, rev: number, wid: string, state: Record<string, unknown> | null }
/** Answers in place of Haelan while set. */
let instead: ((method: string, body: string) => Response | null) | null

const fetch: Fetch = async (input, init) => {
  const { origin, pathname } = new URL(String(input))
  const method = init?.method ?? 'GET', body = String(init?.body ?? '')
  if (origin === OPENGYM) {
    if (gym.status !== 200) return Response.json({ error: 'token not accepted' }, { status: gym.status })
    const { user, rev, wid, state } = gym
    if (pathname === '/api/token/me') return Response.json({ user: { id: user } })
    if (pathname === '/api/token/data/rev') return Response.json({ rev, wid })
    if (pathname === '/api/token/data') { requests.push('READ'); return Response.json({ rev, wid, state }) }
    throw new Error(`openGym has no ${pathname}`)
  }
  if (method !== 'GET') requests.push(method === 'POST' ? `POST ${JSON.parse(body).workouts.length}` : `DELETE ${pathname.split('/').at(-1)}`)
  const other = instead?.(method, body)
  if (other) return other
  const answer = await h.app.inject({ method: method as 'GET', url: pathname, headers: init?.headers as Record<string, string>, ...(body && { payload: body }) })
  return new Response(answer.body, { status: answer.statusCode })
}

const start = () => new Sync({
  fetch, now: () => h.clock.nowMs, log: (line) => lines.push(line),
  config: readConfig({ OPENGYM_URL: OPENGYM, OPENGYM_TOKEN: 'ogt_x', HAELAN_URL: HAELAN, HAELAN_TOKEN: secret, DATA_DIR: dataDir }),
})
const change = (...workouts: unknown[]) => { gym.rev++; gym.state = { ...gym.state, workouts } }

/** What a coach is told, by date: the kg of every set. */
async function inHaelan(): Promise<Record<string, number[]>> {
  const { secret: token } = h.mintMcpToken()
  const answer = await h.app.inject({
    method: 'POST', url: '/mcp',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', host: 'localhost:4235', origin: 'http://localhost:4235' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_strength_sessions', arguments: { from: '2026-01-01', to: '2026-12-31', last: 50 } } },
  })
  const { sessions } = answer.json().result.structuredContent as
    { sessions: { localDate: string, exercises: { sets: { kg: number }[] }[] }[] }
  return Object.fromEntries(sessions.map(({ localDate, exercises }) => [localDate, exercises.flatMap(({ sets }) => sets.map(({ kg }) => kg))]))
}

beforeEach(async () => {
  rebuilding = false
  h = await withServer({ rebuildInFlight: () => rebuilding })
  h.clock.nowMs = NOW
  const session = await h.signIn()
  secret = (await h.app.inject({
    method: 'POST', url: '/api/profile/connector-tokens', payload: { label: 'adapter', sourceName: 'openGym' },
    headers: { authorization: `Bearer ${session}`, origin: 'http://localhost:4235', host: 'localhost:4235' },
  })).json().secret
  dataDir = mkdtempSync(join(tmpdir(), 'haelan-opengym-'))
  lines = []
  requests = []
  instead = null
  gym = { status: 200, user: 'u1', rev: 1, wid: 'a', state: { unit: 'kg', workouts: [workout('w1', 3), workout('w2', 1, 90)] } }
})
afterEach(async () => {
  rmSync(dataDir, { recursive: true, force: true })
  await h.cleanup()
})

describe('a round', () => {
  it('sends the whole history first, and then asks only for the revision', async () => {
    const sync = start()
    await sync.round()
    expect(await inHaelan()).toEqual({ '2026-12-25': [80], '2026-12-27': [90] })
    expect(requests).toEqual(['READ', 'POST 2'])
    await sync.round()
    expect(requests).toEqual(['READ', 'POST 2'])
  })

  it('sends only what is new or changed, and deletes what is gone', async () => {
    const sync = start()
    await sync.round()
    requests = []
    change(workout('w1', 3, 85), workout('w3', 0, 100))
    await sync.round()
    expect(requests).toEqual(['READ', 'POST 2', 'DELETE w2'])
    expect(await inHaelan()).toEqual({ '2026-12-25': [85], '2026-12-28': [100] })
  })

  it('reads again when openGym has the same number with other contents, as after a restore', async () => {
    const sync = start()
    await sync.round()
    gym.wid = 'b'
    gym.state = { unit: 'kg', workouts: [workout('w1', 3)] }
    await sync.round()
    expect(await inHaelan()).toEqual({ '2026-12-25': [80] })
  })

  it('sends a long history in parts', async () => {
    gym.state = { workouts: Array.from({ length: 130 }, (_, day) => workout(`w${day}`, day)) }
    await start().round()
    expect(requests).toEqual(['READ', 'POST 100', 'POST 30'])
  })

  it('sends everything again after a day, since a restored Haelan has lost it', async () => {
    const sync = start()
    await sync.round()
    requests = []
    h.clock.nowMs += DAY - 1
    await sync.round()
    expect(requests).toEqual([])
    h.clock.nowMs += 1
    await sync.round()
    expect(requests).toEqual(['READ', 'POST 2'])
  })
})

describe('deleting', () => {
  it('still deletes after a restart what openGym lost in between', async () => {
    await start().round()
    change(workout('w1', 3))
    await start().round()
    expect(await inHaelan()).toEqual({ '2026-12-25': [80] })
  })

  it.each([
    ['no document', null], ['a document without workouts', { unit: 'kg' }], ['workouts that are no list', { workouts: { w1: {} } }],
  ])('deletes nothing for %s', async (_, state) => {
    const sync = start()
    await sync.round()
    gym.rev++
    gym.state = state
    await sync.round().catch((error: Error) => expect(error.message).toContain('a form this version does not know'))
    expect(Object.keys(await inHaelan())).toHaveLength(2)
  })

  it('keeps a workout that is there but can no longer be sent', async () => {
    const sync = start()
    await sync.round()
    change(workout('w1', 3), workout('w2', 1, 90, { entries: 'a later shape' }))
    await sync.round()
    expect(Object.keys(await inHaelan())).toHaveLength(2)
  })

  it('deletes nothing when the token is of another profile', async () => {
    await start().round()
    gym = { ...gym, user: 'u2', state: { workouts: [workout('other', 5)] } }
    await start().round()
    expect(Object.keys(await inHaelan())).toHaveLength(3)
  })

  it('starts anew with a memory that is broken, and says what that means', async () => {
    await start().round()
    writeFileSync(join(dataDir, 'memory.json'), '{"version":1,"conn')
    requests = []
    await start().round()
    expect(requests).toEqual(['READ', 'POST 2'])
    expect(lines.join('\n')).toContain('cannot be read')
  })
})

describe('when Haelan refuses', () => {
  const tooHeavy = (w = 5_000) => workout('bad', 2, w)

  it('leaves out the workout it names and sends the rest, and says so once', async () => {
    gym.state = { workouts: [workout('w1', 3), tooHeavy(), workout('w2', 1, 90)] }
    const sync = start()
    await sync.round()
    expect(Object.keys(await inHaelan())).toEqual(expect.arrayContaining(['2026-12-25', '2026-12-27']))
    change(workout('w1', 3), tooHeavy(), workout('w2', 1, 95))
    requests = []
    await sync.round()
    expect(requests).toEqual(['READ', 'POST 1'])
    const said = lines.filter((line) => line.includes('left out workout bad'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('kg must be a number from 0 to 2000')
  })

  it('sends it as soon as it was corrected', async () => {
    gym.state = { workouts: [tooHeavy()] }
    const sync = start()
    await sync.round()
    change(tooHeavy(50))
    await sync.round()
    expect(await inHaelan()).toEqual({ '2026-12-26': [50] })
  })

  it('sends in halves what is too large for one request', async () => {
    instead = (_, body) => (body && JSON.parse(body).workouts.length > 1 ? new Response('{}', { status: 413 }) : null)
    await start().round()
    expect(requests).toEqual(['READ', 'POST 2', 'POST 1', 'POST 1'])
    expect(Object.keys(await inHaelan())).toHaveLength(2)
  })

  it('fails the round when the refusal is not about one workout', async () => {
    instead = (method) => (method === 'POST' ? Response.json({ error: { message: 'the body is wrong' } }, { status: 400 }) : null)
    await expect(start().round()).rejects.toThrow('Haelan refuses the request: the body is wrong')
  })

  it('tries again later during a rebuild, and then sends what it could not', async () => {
    const sync = start()
    rebuilding = true
    await expect(sync.round()).rejects.toThrow('Haelan answers 503: a rebuild is in progress')
    rebuilding = false
    await sync.round()
    expect(Object.keys(await inHaelan())).toHaveLength(2)
  })

  it('tries a deletion again that failed halfway', async () => {
    const sync = start()
    await sync.round()
    change(workout('w1', 3))
    rebuilding = true
    await expect(sync.round()).rejects.toThrow('503')
    rebuilding = false
    await sync.round()
    expect(await inHaelan()).toEqual({ '2026-12-25': [80] })
  })

  it.each(['openGym', 'Haelan'])('stops for good on a token that %s does not accept', async (name) => {
    if (name === 'openGym') gym.status = 401
    else secret = 'hc_wrong'
    await expect(start().round()).rejects.toThrow(RefusedTokenError)
  })

  it('names the address to set when one is sent on', async () => {
    instead = () => new Response(null, { status: 301, headers: { location: 'https://haelan.test/' } })
    await expect(start().round()).rejects.toThrow('set the address it ends at')
  })

  it('never writes a token to the log or the file', async () => {
    await start().round()
    expect(lines.join('\n') + readFileSync(join(dataDir, 'memory.json'), 'utf8')).not.toMatch(new RegExp(`ogt_x|${secret}`))
  })
})

describe('the settings', () => {
  const good = { OPENGYM_URL: 'https://gym.example.com/app/', OPENGYM_TOKEN: 'a', HAELAN_URL: 'http://haelan:4235/api/connect/v1/', HAELAN_TOKEN: 'b' }

  it('takes the address as Haelan shows it, and looks every five minutes', () => {
    expect(readConfig(good)).toEqual({
      opengymUrl: 'https://gym.example.com/app', opengymToken: 'a', haelanUrl: 'http://haelan:4235', haelanToken: 'b',
      intervalMs: 300_000, timeZone: 'UTC', dataDir: '/data',
    })
  })

  it('refuses an address with a password or a query, and does not repeat it', () => {
    for (const HAELAN_URL of ['https://me:hunter2@haelan.test', 'https://haelan.test/?key=hunter2']) {
      expect(() => readConfig({ ...good, HAELAN_URL })).toThrow(/^HAELAN_URL must (?!.*hunter2)/)
    }
  })

  it('refuses a token with a line break, and does not repeat it', () => {
    expect(() => readConfig({ ...good, OPENGYM_TOKEN: 'ogt_hunter2\nabc' })).toThrow(/^OPENGYM_TOKEN must (?!.*hunter2)/)
  })

  it('names everything that is wrong at once', () => {
    expect(() => readConfig({ ...good, OPENGYM_URL: 'gym', HAELAN_TOKEN: ' ', INTERVAL_MINUTES: '0', TZ: 'Mars/Base' }))
      .toThrow(/OPENGYM_URL.*HAELAN_TOKEN.*INTERVAL_MINUTES.*TZ/)
  })
})
