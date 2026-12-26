import { describe, it, expect, afterEach, vi } from 'vitest'
import { ApiError } from '../src/api/apiError.js'
import { canonicalUrl } from '../src/demo/canonicalUrl.js'
import type { LogbookOverview, LogbookPage, DayLog } from '@haelan/core/logbook'
import { createDemoTransport, loadFromBundle } from '../src/demo/client.js'
import { LOG_SPAN, logLists } from '../src/demo/logbook.js'
import { event } from './logbookServer.js'

const MANIFEST = {
  '/api/auth/me': 'me.json',
  '/api/v1/p/demo/series?agg=sum&from=2026-09-01&metric=steps&to=2026-09-07': 'series.json',
  '/api/v1/p/demo/sleep/period?anchor=2026-09-01&range=month&source=watch': 'watch.json',
}

const FILES: Record<string, unknown> = {
  'manifest.json': MANIFEST,
  'watch.json': { from: 'watch' },
  'me.json': { personId: 'demo', displayName: 'Demo' },
  'series.json': { series: { steps: { points: [{ date: '2026-09-01', value: 8123 }] } } },
}

function transport() {
  return createDemoTransport(async (file: string) => {
    if (!(file in FILES)) throw new Error(`the test asked for ${file}, which it does not have`)
    return FILES[file]
  })
}

describe('the demo transport', () => {
  it('answers a recorded url from the manifest', async () => {
    const body = await transport().apiGet<{ personId: string }>('/api/auth/me')
    expect(body.personId).toBe('demo')
  })

  it('answers a url spelled differently from the one recorded', async () => {
    // The page builds its query in its own order; the recorder wrote one canonical spelling.
    // This is the guarantee canonicalUrl exists for, asserted where it actually matters.
    const body = await transport().apiGet<{ series: Record<string, unknown> }>(
      '/api/v1/p/demo/series?metric=steps&to=2026-09-07&agg=sum&from=2026-09-01',
    )
    expect(Object.keys(body.series)).toEqual(['steps'])
  })

  it('answers a device joined in this visit with what its highest source recorded', async () => {
    const query = new URLSearchParams({ range: 'month', anchor: '2026-09-01', source: 'device:watch' })
    expect(await transport().apiGet(`/api/v1/p/demo/sleep/period?${query}`)).toEqual({ from: 'watch' })
  })

  it('throws a not_found ApiError for a url nobody recorded', async () => {
    const error = await transport().apiGet('/api/v1/p/demo/series?agg=sum&metric=unicorns')
      .then(() => null, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).kind).toBe('not_found')
    // The UI already renders this kind. A hang or an empty body would render as a broken page.
    expect((error as ApiError).status).toBe(404)
  })

  it('is an Error, so existing catch blocks behave', async () => {
    const error = await transport().apiGet('/nope').then(() => null, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Error)
  })

  it('loads the manifest once however many reads happen', async () => {
    let loads = 0
    const counted = createDemoTransport(async (file: string) => {
      if (file === 'manifest.json') loads += 1
      return FILES[file]
    })
    await counted.apiGet('/api/auth/me')
    await counted.apiGet('/api/auth/me')
    expect(loads).toBe(1)
  })

  it('retries the manifest after a failed load, instead of caching the rejection forever', async () => {
    // A cached rejected promise would fail every read for the rest of the session on a problem
    // that may have already gone away - this proves the second read gets a fresh attempt rather
    // than the first attempt's stale failure.
    let attempts = 0
    const flaky = createDemoTransport(async (file: string) => {
      if (file === 'manifest.json') {
        attempts += 1
        if (attempts === 1) throw new Error('transient host hiccup')
        return MANIFEST
      }
      return FILES[file]
    })

    await expect(flaky.apiGet('/api/auth/me')).rejects.toThrow('transient host hiccup')
    const body = await flaky.apiGet<{ personId: string }>('/api/auth/me')
    expect(body.personId).toBe('demo')
    expect(attempts).toBe(2)
  })
})

describe('the logbook', () => {
  // The demo clock's own day, and what the capture holds of the days before it.
  const TODAY = '2026-09-06'
  const P = '/api/v1/p/demo'
  const [moods, notes, events, presets] = logLists(P) as [string, string, string, string]
  const log = { presets: [], mood: null, counts: { stale: 9 }, note: null, today: TODAY }
  const captured: Record<string, unknown> = {
    [moods]: { items: [{ localDate: '2026-09-05', score: 4 }, { localDate: '2026-07-13', score: 3 }] },
    [notes]: { items: [{ id: 'n1', localDate: '2026-09-04', body: 'Knee is fine again.' }] },
    [events]: { items: [
      { ...event('caffeine', '2026-09-05', '14:30'), id: 'late' }, { ...event('caffeine', '2026-09-05', '08:10'), id: 'early' },
      { ...event('illness', '2026-08-20', '09:00'), id: 'ill' },
    ] },
    [presets]: { kinds: ['illness', 'caffeine', 'Sauna'] },
    [`${P}/glance`]: { today: TODAY, finished: false, log },
    [`${P}/glance?day=2026-09-05`]: { today: '2026-09-05', finished: true, log },
    [`${P}/glance?day=2026-07-13`]: { today: '2026-07-13', finished: true },
  }
  const demo = () => createDemoTransport(async (file) => (
    file === 'manifest.json' ? Object.fromEntries(Object.keys(captured).map((url) => [canonicalUrl(url), url])) : captured[file]))
  const overview = (at: ReturnType<typeof demo>) => at.apiGet<LogbookOverview>(`${P}/logbook/overview`)
  const page = (at: ReturnType<typeof demo>, query = '') => at.apiGet<LogbookPage>(`${P}/logbook${query}`)
  const dayLog = (at: ReturnType<typeof demo>, day: string) => at.apiGet<DayLog>(`${P}/quick-log/day/${day}`)

  it('works the overview and the pages out of the captured lists', async () => {
    const at = demo()
    expect(await overview(at)).toMatchObject({ today: TODAY, firstDay: '2026-07-13', loggedDays: 4, logged: { now: 3, before: 1 } })
    const { days, next, found } = await page(at)
    expect(days.map((day) => day.localDate)).toEqual(['2026-09-05', '2026-09-04', '2026-08-20', '2026-07-13'])
    expect(days[0]!.counts).toEqual([{ kind: 'caffeine', count: 2 }])
    expect([next, found]).toEqual([null, null])
    expect((await page(at, '?before=2026-08-20')).days.map((day) => day.localDate)).toEqual(['2026-07-13'])
  })

  it('opens, logs and empties a day that was never captured', async () => {
    const at = demo()
    expect(await dayLog(at, '2019-02-03')).toEqual({ presets: ['illness', 'caffeine', 'Sauna'], mood: null, counts: {}, note: null, today: TODAY })
    await at.apiSend('PUT', `${P}/moods/2019-02-03`, { score: 5 })
    await at.apiSend('PUT', `${P}/notes/2019-02-03`, { body: 'Snow.' })
    const { id } = await at.apiSend<{ id: string }>('POST', `${P}/quick-log`, { kind: 'sauna', day: '2019-02-03' })
    expect(await dayLog(at, '2019-02-03')).toMatchObject({ mood: 5, counts: { Sauna: 1 }, note: 'Snow.' })
    expect(await at.apiGet(`${P}/events?from=2019-02-03&to=2019-02-03`)).toMatchObject({ items: [{ id, kind: 'sauna' }] })
    expect(await at.apiGet(`${P}/notes?from=2019-02-03&to=2019-02-03`)).toMatchObject({ items: [{ body: 'Snow.' }] })
    expect((await overview(at)).firstDay).toBe('2019-02-03')
    await at.apiSend('DELETE', `${P}/moods/2019-02-03`)
    await at.apiSend('DELETE', `${P}/notes/2019-02-03`)
    await at.apiSend('DELETE', `${P}/events/${id}`)
    expect((await page(at)).days.map((day) => day.localDate)).not.toContain('2019-02-03')
  })

  it("lists one day's events by their time, and leaves a longer list to the capture", async () => {
    const { items } = await demo().apiGet<{ items: { id: string }[] }>(`${P}/events?from=2026-09-05&to=2026-09-05`)
    expect(items.map((item) => item.id)).toEqual(['early', 'late'])
    await expect(demo().apiGet(`${P}/events?from=2026-09-01&to=2026-09-05`)).rejects.toThrow('no recorded response')
    expect(LOG_SPAN.from < '2019-02-03').toBe(true)
  })

  it('leaves View day out where no dashboard is captured', async () => {
    const at = demo()
    await at.apiSend('PUT', `${P}/moods/${TODAY}`, { score: 4 })
    expect((await page(at)).days.map((day) => [day.localDate, day.dashboard])).toEqual([
      [TODAY, true], ['2026-09-05', true], ['2026-09-04', false], ['2026-08-20', false], ['2026-07-13', true],
    ])
  })

  it("counts a visitor's tap, mood and note in the overview and the list", async () => {
    const at = demo()
    await at.apiSend('POST', `${P}/quick-log`, { kind: 'caffeine', day: TODAY })
    await at.apiSend('PUT', `${P}/moods/${TODAY}`, { score: 5 })
    await at.apiSend('PUT', `${P}/notes/${TODAY}`, { body: 'Written here.' })
    const { days, rows, logged } = await overview(at)
    expect(days.at(-1)).toEqual({ localDate: TODAY, logged: true, mood: 5, events: [{ kind: 'caffeine', count: 1 }] })
    expect(rows.find((row) => row.kind === 'caffeine')!.now).toBe(3)
    expect(logged.now).toBe(4)
    expect((await page(at)).days[0]).toMatchObject({ localDate: TODAY, mood: 5, note: 'Written here.' })
    expect(await at.apiGet(`${P}/glance`)).toMatchObject({ log: { mood: 5, counts: { caffeine: 1 }, note: 'Written here.' } })
  })

  it('searches over the captured days and what the visitor wrote', async () => {
    const at = demo()
    await at.apiSend('PUT', `${P}/notes/2026-09-01`, { body: 'My knee again' })
    const found = await page(at, '?q=KNEE')
    expect(found.found).toBe(2)
    expect(found.days.map((day) => day.localDate)).toEqual(['2026-09-04', '2026-09-01'])
    expect((await page(at, '?q=ziek&kinds=illness,injury')).days.map((day) => day.localDate)).toEqual(['2026-08-20'])
  })

  it("lowers the day's count when a captured event is removed, and Undo raises it", async () => {
    const at = demo()
    const counts = async () => [
      (await page(at)).days.find((day) => day.localDate === '2026-09-05')!.counts[0]?.count,
      (await dayLog(at, '2026-09-05')).counts.caffeine,
      (await at.apiGet<{ log: DayLog }>(`${P}/glance?day=2026-09-05`)).log.counts.caffeine,
    ]
    expect(await counts()).toEqual([2, 2, 2])
    await at.apiSend('DELETE', `${P}/events/early`)
    expect(await counts()).toEqual([1, 1, 1])
    const { startedAtMs, startedAtOffsetMinutes } = event('caffeine', '2026-09-05', '08:10')
    await at.apiSend('POST', `${P}/events`, { kind: 'caffeine', startedAtMs, startedAtOffsetMinutes })
    expect(await counts()).toEqual([2, 2, 2])
  })

  it('carries the saved chips into every day, and gives no log to a glance without one', async () => {
    const at = demo()
    await at.apiSend('PUT', `${P}/quick-log/presets`, { kinds: ['Sauna'] })
    expect((await dayLog(at, TODAY)).presets).toEqual(['Sauna'])
    // A past day's glance names that day, and its log the real today, which the Log button reads.
    expect(await at.apiGet(`${P}/glance?day=2026-09-05`)).toMatchObject({ today: '2026-09-05', log: { presets: ['Sauna'], mood: 4, today: TODAY } })
    expect(await at.apiGet(`${P}/glance?day=2026-07-13`)).toEqual({ today: '2026-07-13', finished: true })
  })
})

describe('loadFromBundle', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('turns a thrown fetch into an unreachable ApiError, not a raw error', async () => {
    // An ad blocker, an aborted navigation, or the static host simply not answering - a thrown
    // fetch is never a status, and api/client.ts's own apiSend treats it the same way.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network request failed')))

    const error = await loadFromBundle('manifest.json').then(() => null, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).kind).toBe('unreachable')
  })

  it('turns a body that will not parse into a transient ApiError, not unreachable', async () => {
    // A corrupt or truncated fixture that still shipped with the build - the host answered, so
    // this is a different failure than the network never responding, and must not claim to be one.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
    }))

    const error = await loadFromBundle('manifest.json').then(() => null, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(ApiError)
    // The concrete kind client.ts's own comment documents for this failure, not merely "anything
    // but unreachable": that weaker assertion would stay green even if this path regressed to a
    // third, wrong kind instead of the two it is meant to choose between.
    expect((error as ApiError).kind).toBe('transient')
  })
})
