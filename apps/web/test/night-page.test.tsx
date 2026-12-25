// @vitest-environment happy-dom
//
// happy-dom because the page's arrows are buttons that navigate on click, and the only way to see
// where one goes is to press it and read the URL it left behind.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nProvider } from '../src/i18n/index.js'
import { queryKeys } from '../src/api/queryKeys.js'
import type { Session } from '../src/auth/session.js'
import { sourceNamesKey } from '../src/data/useSourceNames.js'
import { nightPageKey } from '../src/data/useNightPage.js'
import type { NightPageData } from '../src/data/useNightPage.js'
import * as echarts from 'echarts'
import { CHART_VARS } from '../src/charts/tokens.js'
import { NightDetail } from '../src/pages/NightDetail.js'
import { navigate } from '../src/router.js'
import { PHONE_MEDIA_QUERY } from '../src/ui/breakpoint.js'
import { morningSummaryOfMorning } from '@haelan/core'
import { pumpUntil } from './flush.js'
import { NIGHT_DATE, NIGHT_NEXT, NIGHT_PREVIOUS, nightPageFixture, withBlankFigures } from './fixtures/nightPage.js'

// happy-dom applies no stylesheet, so the page's charts throw "missing chart token" without this.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
// Except the warning colour, so a strip's out-of-usual day dot can be told from an ordinary one.
const NEGATIVE = '#ff0000'
document.documentElement.style.setProperty('--negative', NEGATIVE)

let container: HTMLDivElement | null = null
let root: Root | null = null
let restoreFetch: (() => void) | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  window.history.replaceState(null, '', `/sleep/night/${NIGHT_DATE}`)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
  restoreFetch?.()
  restoreFetch = null
})

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false,
  timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 450, sleepUseBaseline: false, quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

/**
 * Everything the page asks for beyond what the cache is seeded with: the old sections still below
 * the new ones (NightTraces' intraday windows, NightSessions' notes), all answering empty, and the
 * night page itself answering 404, which only the missing-night case ever reaches - every other
 * case seeds that key and never fetches it.
 */
type NightAnswer = { status: number, body: unknown }
const NO_SUCH_NIGHT: NightAnswer = { status: 404, body: { error: { code: 'not_found', reason: 'no_such_night', message: 'no night' } } }

function stubFetch(night: NightAnswer = NO_SUCH_NIGHT, heartRate: unknown[] = []): void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (init?.method === 'POST' && url.endsWith('/overrides')) return json({ id: 'o1', affected: { from: NIGHT_DATE, to: NIGHT_DATE }, applied: true })
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (init?.method === 'POST') return json({ id: 'o1', affected: { from: NIGHT_DATE, to: NIGHT_DATE }, applied: true })
    if (url.includes('/night/')) return json(night.body, night.status)
    if (url.includes('/intraday/window')) return json({ points: url.includes('metric=heart_rate') ? heartRate : [], reduction: null })
    if (url.includes('/sources')) return json({ items: [] })
    return json({ items: [], cursor: null })
  }) as typeof fetch
  restoreFetch = () => { globalThis.fetch = original }
}

async function mount(page: NightPageData | null, lng: 'en' | 'nl' = 'en', night?: NightAnswer, heartRate?: unknown[],
  previous?: NightPageData): Promise<HTMLDivElement> {
  stubFetch(night, heartRate)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  client.setQueryData(sourceNamesKey('p1'), { items: [] })
  if (page !== null) client.setQueryData(nightPageKey('p1', NIGHT_DATE), page)
  if (previous !== undefined) client.setQueryData(nightPageKey('p1', NIGHT_PREVIOUS), previous)
  act(() => {
    root!.render(<I18nProvider lng={lng}><QueryClientProvider client={client}><NightDetail /></QueryClientProvider></I18nProvider>)
  })
  await pumpUntil(() => !container!.innerHTML.includes('>Loading<'), 'the night page to leave its loading state')
  // Twice in a row: react-query tells the page of the last answer a turn after the cache has it.
  let idle = 0
  await pumpUntil(() => {
    idle = client.isFetching() + client.isMutating() === 0 ? idle + 1 : 0
    return idle === 2
  }, 'the page to have nothing left in flight')
  return container!
}

const text = (host: ParentNode, selector: string) => host.querySelector(selector)?.textContent
const button = (host: ParentNode, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)

// Each mini row as [label, value, verdict], read cell by cell rather than as one run of text, so a
// value that changed format ("94" for "94 %") fails on its own cell.
function minis(host: ParentNode): string[][] {
  return [...host.querySelectorAll('.detail-minis .figure-row')].map((row) => [
    text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
  ])
}

describe('the night page\'s top', () => {
  it('is titled with the night\'s date and says when it ran and who recorded it', async () => {
    const host = await mount(nightPageFixture())
    expect(text(host, '.detail-page h1')).toBe('Sunday, September 6')
    // Bed and wake are the page's own bedtime and wake time figures, 00:08 and 07:09.
    expect(text(host, '.dash-date')).toBe('Bedtime 00:08 · wake time 07:09 · watch')
  })

  it('steps to the neighbouring nights the payload names', async () => {
    const host = await mount(nightPageFixture())
    act(() => { button(host, 'Previous night')!.click() })
    expect(window.location.pathname).toBe(`/sleep/night/${NIGHT_PREVIOUS}`)
    // Back through the router, so the page re-renders on the seeded night rather than the one it
    // just stepped to, which this cache has no answer for.
    act(() => { navigate(`/sleep/night/${NIGHT_DATE}`) })
    act(() => { button(host, 'Next night')!.click() })
    expect(window.location.pathname).toBe(`/sleep/night/${NIGHT_NEXT}`)
  })

  it('keeps the reader\'s source when it steps', async () => {
    window.history.replaceState(null, '', `/sleep/night/${NIGHT_DATE}?source=phone`)
    const host = await mount(nightPageFixture())
    act(() => { button(host, 'Previous night')!.click() })
    expect(window.location.pathname + window.location.search).toBe(`/sleep/night/${NIGHT_PREVIOUS}?source=phone`)
  })

  // Both nights in the cache, so the page swaps one payload for the other without a loading state
  // in between, and whatever a section kept in its own state came along.
  it('closes an open recording\'s panel when the reader goes to another night', async () => {
    const page = nightPageFixture()
    const host = await mount(page, 'en', undefined, undefined,
      { ...page, localDate: NIGHT_PREVIOUS, night: { ...page.night!, localDate: NIGHT_PREVIOUS } })
    act(() => { host.querySelector<HTMLButtonElement>('.night-session button')!.click() })
    expect(document.querySelector('dialog[open]')).not.toBeNull()
    act(() => { navigate(`/sleep/night/${NIGHT_PREVIOUS}`) })
    expect(text(host, '.night-session-label')).toBeDefined()
    expect(document.querySelector('dialog[open]')).toBeNull()
  })

  // Without its only recording the night answers 404, and the page has nothing left to hold the dialog.
  it('keeps a note that is typed while the night\'s only recording is left out, and reads the night again once it closes', async () => {
    const host = await mount(nightPageFixture())
    act(() => { host.querySelector<HTMLButtonElement>('.night-session button')!.click() })
    const dialog = () => document.querySelector('dialog')
    const press = (selector: string, label?: string) => act(() => {
      [...dialog()!.querySelectorAll<HTMLButtonElement>(selector)].find((found) => label === undefined || found.textContent === label)!.click()
    })
    const type = (value: string) => {
      const input = dialog()!.querySelector<HTMLInputElement>('input.input')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
    }
    press('.segment', 'Add a note')
    type('a long walk')
    press('.segment', 'Exclude')
    type('it was the cat')
    press('button[type="submit"]')
    await pumpUntil(() => dialog()?.querySelector('.segment[aria-pressed="true"]')?.textContent === 'Add a note', 'the note to come into view')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(dialog()?.querySelector<HTMLInputElement>('input.input')?.value).toBe('a long walk')
    press('button[type="submit"]')
    await pumpUntil(() => host.textContent!.includes('No night recorded'), 'the night to be read again')
    expect(dialog()).toBeNull()
  })

  it('disables the arrow with no night behind it', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, nav: { previous: NIGHT_PREVIOUS, next: null } })
    expect(button(host, 'Next night')!.disabled).toBe(true)
    expect(button(host, 'Previous night')!.disabled).toBe(false)
  })

  // A button in the arrows' own group, the dashboard's Today button's place, so the header row is
  // one row of like controls rather than two groups that wrap apart on a phone.
  it('links back to every night from a button in the arrows\' row', async () => {
    const host = await mount(nightPageFixture())
    const link = host.querySelector<HTMLAnchorElement>('.dash-header .day-nav a.button.day-nav-back')
    expect(link?.textContent).toBe('All nights')
    expect(link?.getAttribute('href')).toBe('/sleep')
    expect(link?.parentElement?.querySelectorAll('button.day-nav-btn')).toHaveLength(2)
  })

  // The same header row the dashboard draws (PageHeader), class for class.
  it('is the dashboard\'s header row', async () => {
    const host = await mount(nightPageFixture())
    const header = host.querySelector('.detail-page > .dash-header')!
    expect(header.querySelector('.dash-heading > h1.dash-title')?.textContent).toBe('Sunday, September 6')
    expect(header.querySelector('.dash-heading > p.dash-date')).not.toBeNull()
    expect(header.querySelector(':scope > .day-nav[role="group"]')?.getAttribute('aria-label')).toBe('Nights')
  })
})

describe('the night page\'s hero', () => {
  it('leads with the time asleep and where it sits against the usual', async () => {
    const host = await mount(nightPageFixture())
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent).toBe('Time asleep')
    expect(text(host, '.detail-hero-value')).toBe('6h\u00a036m')
    expect(text(host, '.detail-verdict')).toBe('within your usual 5h\u00a006m – 7h\u00a048m')
    expect(text(host, '.detail-hero .dash-caption')).toBe('this night and the six before it')
    expect(host.querySelector('.detail-hero [role="img"][aria-label="Time asleep"]')).not.toBeNull()
  })

  // F5: every labelled card is a section under its own heading, not a span a screen reader's
  // heading list skips; the page had one heading (its h1) before.
  it('names each labelled card with a heading', async () => {
    const host = await mount(nightPageFixture())
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector(':scope > h2.label')?.textContent).toBe('Time asleep')
    expect(host.querySelectorAll('.detail-page .card > h2.label').length).toBeGreaterThanOrEqual(5)
  })

  it('is left out when the night has no time asleep', async () => {
    const host = await mount(withBlankFigures(nightPageFixture(), ['asleep']))
    expect(host.querySelector('.detail-hero')).toBeNull()
    expect(host.textContent).not.toContain('Time asleep')
    // The rest of the page still draws.
    expect(host.querySelector('.detail-minis')).not.toBeNull()
  })

  it('draws no strip for a figure with fewer than two nights to join', async () => {
    const page = nightPageFixture()
    const asleep = page.figures.asleep
    const lone = { ...asleep, strip: asleep.strip!.map((day, i, all) => (i === all.length - 1 ? day : { ...day, value: null })) }
    const host = await mount({ ...page, figures: { ...page.figures, asleep: lone } })
    expect(host.querySelector('.detail-hero')).not.toBeNull()
    expect(host.querySelector('.detail-hero [role="img"]')).toBeNull()
  })
})

describe('the night page in Dutch', () => {
  it('words the hero and the four figures from the Dutch catalogue', async () => {
    const host = await mount(nightPageFixture(), 'nl')
    expect(host.querySelector('.detail-hero')?.closest('.card')?.querySelector('.label')?.textContent).toBe('Tijd in slaap')
    // The hero's own duration, whole: Dutch writes the hour "u" (for "uur"), never the English "h".
    expect(text(host, '.detail-hero-value')).toBe('6u\u00a036m')
    expect(text(host, '.detail-verdict')).toBe('binnen je gebruikelijke bereik 5u\u00a006m – 7u\u00a048m')
    expect(text(host, '.detail-hero .dash-caption')).toBe('deze nacht en de zes ervoor')
    expect(minis(host)).toEqual([
      ['Efficiëntie', '94\u00a0%', 'binnen je gebruikelijke bereik 88 – 96\u00a0%'],
      ['Diepe slaap', '1u\u00a004m', 'onder je gebruikelijke bereik 1u\u00a010m – 1u\u00a040m'],
      ['REM', '2u\u00a003m', 'binnen je gebruikelijke bereik 1u\u00a030m – 2u\u00a010m'],
      ['Naar bed', '00:08', 'binnen je gebruikelijke bereik 23:30 – 00:20'],
    ])
    expect(text(host, '.dash-date')).toBe('Naar bed 00:08 · wakker geworden 07:09 · watch')
  })

  it('names the hypnogram lanes in Dutch', async () => {
    const host = await mount(nightPageFixture(), 'nl')
    const chart = host.querySelector<HTMLDivElement>('[role="img"][aria-label="De nacht"]')!
    const option = echarts.getInstanceByDom(chart)?.getOption() as { yAxis: { data: string[] }[] }
    expect(option.yAxis[0]!.data).toEqual(['Diep', 'Licht', 'REM', 'Wakker'])
  })
})

describe('the night page\'s four figures', () => {
  it('are efficiency, deep sleep, REM and bedtime, each with its verdict', async () => {
    const host = await mount(nightPageFixture())
    expect(minis(host)).toEqual([
      ['Efficiency', '94\u00a0%', 'within your usual 88 – 96\u00a0%'],
      ['Deep sleep', '1h\u00a004m', 'below your usual 1h\u00a010m – 1h\u00a040m'],
      ['REM', '2h\u00a003m', 'within your usual 1h\u00a030m – 2h\u00a010m'],
      ['Bedtime', '00:08', 'within your usual 23:30 – 00:20'],
    ])
    // Deep sleep is short, and the server said that is worse; the verdict carries its colour.
    expect(host.querySelectorAll('.detail-minis .figure-row-verdict')[1]?.className).toBe('figure-row-verdict worse')
    expect(text(host, '.detail-minis .dash-caption')).toBe('each line: this night and the six before it · band = your usual range')
  })

  it('say there is no usual yet for a figure the server sent no usual for', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, figures: { ...page.figures, rem: { ...page.figures.rem, baseline: null, standing: null, judged: null } } })
    expect(minis(host)[2]).toEqual(['REM', '2h\u00a003m', 'no usual yet'])
  })

  it('colour each strip day dot by where the server said that day stood', async () => {
    const host = await mount(nightPageFixture())
    // Deep sleep's last night (64 minutes) sits below its usual 70-100: its dot takes the warning colour.
    const chart = host.querySelector<HTMLDivElement>('.detail-minis [role="img"][aria-label="Deep sleep"]')!
    const option = echarts.getInstanceByDom(chart)?.getOption() as { series: { data: ({ itemStyle?: { color?: string } } | null)[] }[] }
    const dots = option.series.find((s) => Array.isArray(s.data) && s.data.some((d) => d !== null && typeof d === 'object' && 'itemStyle' in d))!
    expect(dots.data.at(-1)?.itemStyle?.color).toBe(NEGATIVE)
    expect(dots.data[0]?.itemStyle?.color).not.toBe(NEGATIVE)
  })

  it('leave out a figure the night has no reading for, and only that one', async () => {
    const host = await mount(withBlankFigures(nightPageFixture(), ['efficiency']))
    expect(minis(host).map(([label]) => label)).toEqual(['Deep sleep', 'REM', 'Bedtime'])
  })

  it('leave out the whole card when none of the four has a reading', async () => {
    const host = await mount(withBlankFigures(nightPageFixture(), ['efficiency', 'deep', 'rem', 'bedtime']))
    expect(host.querySelector('.detail-minis')).toBeNull()
    expect(host.querySelector('.detail-hero')).not.toBeNull()
    // The card itself, not only its rows: a frame holding just its caption would still take a row.
    expect(host.textContent).not.toContain('each line: this night and the six before it')
  })
})

describe('the night page\'s night card', () => {
  it('draws the stages under its own label, with each stage\'s time and share of the night', async () => {
    const host = await mount(nightPageFixture())
    const card = host.querySelector('.detail-legend')?.closest('.card')
    expect(card?.querySelector('.label')?.textContent).toBe('The night')
    expect(card?.querySelector('[role="img"][aria-label="The night"]')).not.toBeNull()
    // Deep, light and REM carry the server's share of the night; awake is its minutes alone.
    expect([...host.querySelectorAll('.detail-legend li')].map((item) => item.textContent)).toEqual([
      'Deep 1h\u00a004m · 16 %', 'Light 3h\u00a029m · 53 %', 'REM 2h\u00a003m · 31 %', 'Awake 0h\u00a025m',
    ])
    // Naps are the More card's to say, not this one's.
    expect(card?.querySelector('.night-naps')).toBeNull()
    expect(card?.textContent).not.toContain('No naps recorded')
  })

  it('describes the hypnogram by its legend', async () => {
    const host = await mount(nightPageFixture())
    const chart = host.querySelector('[role="img"][aria-label="The night"]')!
    const describedBy = chart.getAttribute('aria-describedby')
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe('Deep 1h\u00a004m · 16 %Light 3h\u00a029m · 53 %REM 2h\u00a003m · 31 %Awake 0h\u00a025m')
  })

  // The fixture's awake figure and its awake lane agree at 25 minutes, so the note stays away.
  it('says nothing about awake time when the lane and the night\'s figure agree', async () => {
    const host = await mount(nightPageFixture())
    expect(host.textContent).not.toContain('Awake counts the awake stages drawn above')
  })

  it('says why the awake lane reads lower when the night\'s own figure counts more', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, figures: { ...page.figures, awake: { ...page.figures.awake, value: 40 } } })
    // After the stage timing rows, which sit between the legend and this note.
    expect(text(host, '.detail-legend + .detail-rows + .hypnogram-totals')).toBe('Awake counts the awake stages drawn above and nothing '
      + 'else. The night\'s own awake minutes also count restless time and the gaps between the night\'s separate '
      + 'pieces, so that figure reads higher.')
  })

  it('leaves a stage\'s share off when the server sent none for it', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, stagePercent: { ...page.stagePercent, rem: null } })
    expect([...host.querySelectorAll('.detail-legend li')].map((item) => item.textContent)[2]).toBe('REM 2h\u00a003m')
  })

  // A device that recorded a span but no stages leaves nothing for a hypnogram to draw, and an
  // empty chart would claim a night with no deep, light or REM sleep in it - so the chart and its
  // legend are absent. With no traces either (this file's stub answers every trace empty), the
  // card has nothing left to say and closes up (from night-stages.test.tsx, moved here with
  // NightStages).
  it('draws no hypnogram when the night carries no staged segments', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, night: { ...page.night, segments: [] } })
    expect(host.querySelector('.detail-legend')).toBeNull()
    expect(host.querySelector('[role="img"][aria-label="The night"]')).toBeNull()
  })

  // ASLEEP and RESTLESS are recognised by the derive layer and staged by nobody; a segment carrying
  // either drops out rather than being drawn as light sleep (from night-stages.test.tsx).
  it('drops a segment nobody staged rather than drawing it as light sleep', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      night: {
        ...page.night,
        segments: [
          { stage: 'DEEP', startMs: page.night.startMs, endMs: page.night.startMs + 60 * 60_000 },
          { stage: 'RESTLESS', startMs: page.night.startMs + 60 * 60_000, endMs: page.night.startMs + 70 * 60_000 },
        ],
      },
    })
    expect([...host.querySelectorAll('.detail-legend li')].map((item) => item.textContent)).toEqual(['Deep 1h\u00a000m · 16 %'])
  })
})

describe('the night page\'s week', () => {
  it('draws the week\'s bed and wake times in the schedule card, and how much bedtime varied', async () => {
    const host = await mount(nightPageFixture())
    const card = host.querySelector('[aria-label="Sleep schedule"]')?.closest('.card')
    expect(card?.querySelector('.label')?.textContent).toBe('Sleep schedule')
    expect(card?.querySelectorAll('tbody tr')).toHaveLength(7)
    expect(text(card!, '.detail-verdict')).toBe('Bedtime varied ±28\u00a0min this week · your usual ±20 – 35\u00a0min')
  })

  // The bars are the seven nights' bed and wake placed on the chart's own axis: bed shifted past
  // the axis's noon into the evening frame (-20, 23:40, is 1420) and wake that plus the night's
  // length, so a bar never runs backwards and never falls outside the window drawn.
  it('draws a bar from bed to wake for each of the seven nights, inside the axis', async () => {
    const host = await mount(nightPageFixture())
    const chart = host.querySelector<HTMLDivElement>('[role="img"][aria-label="Sleep schedule"]')!
    const option = echarts.getInstanceByDom(chart)?.getOption() as {
      series: { type: string, data: number[][], markArea?: { data: { yAxis: number }[][] } }[]
      yAxis: { min: number, max: number }[]
    }
    const bars = option.series.find((s) => s.type === 'custom')!
    expect(bars.data.map(([, bed, wake]) => [bed, wake])).toEqual([
      [1420, 1822], [1430, 1866], [1445, 1831], [1415, 1835], [1470, 1838], [1425, 1886], [1448, 1869],
    ])
    const { min, max } = option.yAxis[0]!
    for (const [, bed, wake] of bars.data) {
      expect(bed).toBeGreaterThanOrEqual(min)
      expect(wake).toBeLessThanOrEqual(max)
    }
    // The usual bed (23:30-00:20) and wake (06:30-07:30) bands, in the same frame as the bars.
    expect(bars.markArea?.data.map(([from, to]) => [from!.yAxis, to!.yAxis])).toEqual([[1410, 1460], [1830, 1890]])
  })

  it('draws no usual bands on the schedule when the usual is thin', async () => {
    const page = nightPageFixture()
    const thin = (f: typeof page.figures.bedtime) => ({ ...f, baseline: { ...f.baseline!, thin: true }, standing: null, judged: null })
    const host = await mount({ ...page, figures: { ...page.figures, bedtime: thin(page.figures.bedtime), waketime: thin(page.figures.waketime) } })
    const chart = host.querySelector<HTMLDivElement>('[role="img"][aria-label="Sleep schedule"]')!
    const option = echarts.getInstanceByDom(chart)?.getOption() as { series: { type: string, markArea?: { data?: unknown[] } }[] }
    expect(option.series.find((s) => s.type === 'custom')?.markArea?.data ?? []).toEqual([])
  })

  it('describes the schedule chart by its variability line', async () => {
    const host = await mount(nightPageFixture())
    const describedBy = host.querySelector('[role="img"][aria-label="Sleep schedule"]')!.getAttribute('aria-describedby')
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe('Bedtime varied ±28\u00a0min this week · your usual ±20 – 35\u00a0min')
  })

  // Under four nights in the week there is no variability to print (derive's own floor), and the line
  // printed the absent dash as if it were a figure.
  it('leaves the variability line out in a week with no variability, and describes the chart by nothing', async () => {
    const page = nightPageFixture()
    const variability = { ...page.figures.bedtimeVariability, value: null, standing: null, judged: null }
    const host = await mount({ ...page, figures: { ...page.figures, bedtimeVariability: variability } })
    const chart = host.querySelector('[role="img"][aria-label="Sleep schedule"]')!
    expect(chart.closest('.card')?.textContent).not.toContain('Bedtime varied')
    expect(chart.getAttribute('aria-describedby')).toBeNull()
  })

  it('hides the schedule card when neither bedtime nor waketime carries a strip', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      figures: {
        ...page.figures,
        bedtime: { ...page.figures.bedtime, strip: null },
        waketime: { ...page.figures.waketime, strip: null },
      },
    })
    expect(host.querySelector('[aria-label="Sleep schedule"]')).toBeNull()
    // The balance card, its neighbour in the same row, takes the whole row rather than leaving half of it empty.
    expect(host.querySelector('[aria-label="Sleep balance"]')?.closest('.card')?.getAttribute('data-span')).toBe('12')
  })

  it('hides the balance card when no night of the week has a balance, and the schedule takes the row', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page, balance: { ...page.balance, nights: page.balance.nights.map((n) => ({ ...n, difference: null })), total: 0 },
    })
    expect(host.querySelector('[aria-label="Sleep balance"]')).toBeNull()
    expect(host.querySelector('[aria-label="Sleep schedule"]')?.closest('.card')?.getAttribute('data-span')).toBe('12')
  })

  it('sits the two cards side by side when both have something to draw', async () => {
    const host = await mount(nightPageFixture())
    expect(host.querySelector('[aria-label="Sleep schedule"]')?.closest('.card')?.getAttribute('data-span')).toBe('6')
    expect(host.querySelector('[aria-label="Sleep balance"]')?.closest('.card')?.getAttribute('data-span')).toBe('6')
  })

  it('totals the week\'s balance, signed, against the target it was drawn from', async () => {
    const host = await mount(nightPageFixture())
    const card = host.querySelector('[aria-label="Sleep balance"]')?.closest('.card')
    expect(card?.querySelector('.label')?.textContent).toBe('Sleep balance')
    expect(text(card!, '.night-week-total')).toBe('-7h 24m')
    expect(card?.textContent).toContain('against your target of 7h 30m')
    expect(text(card!, '.night-week-bars-caption')).toBe('each bar: that night against your target')
    expect(card?.querySelectorAll('tbody tr')).toHaveLength(7)
    const describedBy = card!.querySelector('[role="img"]')!.getAttribute('aria-describedby')
    expect(document.getElementById(describedBy ?? '')?.textContent).toBe('-7h 24m against your target of 7h 30m')
  })

  it('signs a week ahead of its target with a plus', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, balance: { ...page.balance, total: 26 } })
    expect(text(host, '.night-week-total')).toBe('+0h 26m')
  })

  it('words the balance in Dutch against the target', async () => {
    const host = await mount(nightPageFixture(), 'nl')
    expect(text(host, '.night-week-against')).toBe('ten opzichte van je doel van 7u 30m')
    expect(text(host, '.night-week-bars-caption')).toBe('elke balk: die nacht tegenover je doel')
  })

  it('words the balance in Dutch against the usual', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, balance: { ...page.balance, zeroLine: { minutes: 400, source: 'baseline' } } }, 'nl')
    expect(text(host, '.night-week-against')).toBe('ten opzichte van je gebruikelijke 6u 40m')
    expect(text(host, '.night-week-bars-caption')).toBe('elke balk: die nacht tegenover je gebruikelijke')
  })

  it('names the usual instead of a target when the zero line is the baseline', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, balance: { ...page.balance, zeroLine: { minutes: 400, source: 'baseline' } } })
    const card = host.querySelector('[aria-label="Sleep balance"]')?.closest('.card')
    expect(card?.textContent).toContain('against your usual 6h 40m')
    expect(text(card!, '.night-week-bars-caption')).toBe('each bar: that night against your usual')
  })
})

describe('the night page\'s morning after', () => {
  it('labels the card "The morning after"', async () => {
    const host = await mount(nightPageFixture())
    const card = host.querySelector('.night-grp')?.closest('.card')
    expect(card?.querySelector('.label')?.textContent).toBe('The morning after')
  })

  it('draws the recovery ring with the index and its band, resting HR, HRV and skin temperature as strips, and breathing and oxygen as bars', async () => {
    const host = await mount(nightPageFixture())
    const card = host.querySelector('.night-grp')?.closest('.card')!
    expect(card.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('Recovery index 68')
    expect(card.querySelector('.score-ring-value')?.textContent).toBe('68')
    expect(card.textContent).toContain('Around your usual')

    const rows = [...card.querySelectorAll('.figure-row')].map((row) => [
      text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
    ])
    expect(rows).toEqual([
      ['Resting heart rate', '54\u00a0bpm', 'within your usual 51 – 57\u00a0bpm'],
      ['HRV', '49\u00a0ms', 'within your usual 42 – 60\u00a0ms'],
      ['Breathing in sleep', '14.2\u00a0breaths/min', 'within your usual 13.0 – 15.5\u00a0breaths/min'],
      ['Oxygen (SpO2)', '95.4\u00a0%', 'within your usual 94.5 – 97.0\u00a0%'],
      // A deviation, so its usual is worded as one too: the band's edges less its centre.
      ['Skin temperature', '+0.6\u00a0°C', 'above your usual ±0.3\u00a0°C'],
      // Last, the mockup's place for it.
      ['Sleeping heart-rate dip', '13\u00a0%', 'within your usual 9 – 16\u00a0%'],
    ])
    // Resting HR, HRV and skin temperature are the rows with a trend (a strip); breathing and
    // oxygen draw a bar instead, the spec's and the mockup's own split.
    expect(card.querySelectorAll('[role="img"][aria-label="Resting heart rate"]')).toHaveLength(1)
    // Named for when, since the night card above draws an HRV chart of its own.
    expect(card.querySelectorAll('[role="img"][aria-label="HRV this morning"]')).toHaveLength(1)
    expect(card.querySelectorAll('[role="img"][aria-label="Skin temperature"]')).toHaveLength(1)
    // The dip draws a bar too: it has no strip.
    expect(card.querySelectorAll('.figure-row-bar')).toHaveLength(3)
    expect(card.querySelectorAll('[role="img"][aria-label="Sleeping heart-rate dip"]')).toHaveLength(0)
  })

  it('lays the readings out three across', async () => {
    // Root-relative: happy-dom gives import.meta.url an http scheme, so a URL-relative path cannot be read.
    const css = readFileSync('apps/web/src/app.css', 'utf8')
    expect(css).toMatch(/\.detail-rows\[data-columns="3"\][^{]*\{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/)
    expect((await mount(nightPageFixture())).querySelector('.night-grp .detail-rows[data-columns="3"]')).not.toBeNull()
  })

  it('colours the skin temperature strip\'s warm nights by where the server said they stood', async () => {
    const host = await mount(nightPageFixture())
    const chart = host.querySelector<HTMLDivElement>('.night-grp [role="img"][aria-label="Skin temperature"]')!
    const option = echarts.getInstanceByDom(chart)?.getOption() as { series: { data: ({ itemStyle?: { color?: string } } | null)[] }[] }
    const dots = option.series.find((s) => Array.isArray(s.data) && s.data.some((d) => d !== null && typeof d === 'object' && 'itemStyle' in d))!
    // 33.4 and 33.6 sit above the 32.7-33.3 usual; 33.0 does not.
    expect(dots.data.slice(-2).map((d) => d?.itemStyle?.color)).toEqual([NEGATIVE, NEGATIVE])
    expect(dots.data[0]?.itemStyle?.color).not.toBe(NEGATIVE)
  })

  it('words an uneven skin temperature usual as its two signed edges', async () => {
    const page = nightPageFixture()
    const skin = { ...page.morning.skinTemperature, baseline: { center: 33, low: 32.8, high: 33.3, thin: false } }
    const host = await mount({ ...page, morning: { ...page.morning, skinTemperature: skin } })
    const row = [...host.querySelectorAll('.night-grp .figure-row')].at(-2)!
    expect(text(row, '.figure-row-verdict')).toBe('above your usual -0.2 – +0.3\u00a0°C')
  })

  it('falls back to the skin temperature reading itself when there is no deviation to show', async () => {
    const page = nightPageFixture()
    const skin = { ...page.morning.skinTemperature, baseline: { center: 33, low: 32.7, high: 33.3, thin: true }, standing: null, judged: null }
    const host = await mount({ ...page, morning: { ...page.morning, skinTemperature: skin, skinTemperatureDeviation: null } })
    const row = [...host.querySelectorAll('.night-grp .figure-row')].at(-2)!
    expect(text(row, '.figure-row-value')).toBe('33.6\u00a0°C')
    expect(text(row, '.figure-row-verdict')).toBe('not enough history for a usual yet')
    expect(row.textContent).not.toContain('— °C')
  })

  it('gives the recovery index its usual and what it is made of', async () => {
    const page = nightPageFixture()
    const recovery = page.morning.recovery
    const index = { ...recovery.index, baseline: { center: 66, low: 55, high: 78, thin: false }, standing: 'within' as const }
    const host = await mount({ ...page, morning: { ...page.morning, recovery: { ...recovery, index } } })
    const dial = host.querySelector('.night-grp .dash-dial')!
    expect(text(dial, '.night-recovery-usual')).toBe('within your usual 55 – 78')
    expect(text(dial, '.night-recovery-from')).toBe('from HRV, resting heart rate, breathing, sleep and bedtime')
  })

  it('leaves an input the index went without out of what it is made of', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, morning: { ...page.morning, recovery: { ...page.morning.recovery, missing: ['hrv'] } } })
    expect(text(host, '.night-recovery-from')).toBe('from resting heart rate, breathing, sleep and bedtime')
  })

  it('says there is no usual to compare against rather than leaving a row\'s hidden description empty', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      morning: { ...page.morning, restingHeartRate: { ...page.morning.restingHeartRate, baseline: null, standing: null, judged: null } },
    })
    const card = host.querySelector('.night-grp')?.closest('.card')!
    expect(text(card, '.figure-row-verdict')).toBe('no usual yet')
  })

  it('leaves out a reading the morning has none for, and only that one', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, morning: { ...page.morning, breathing: { ...page.morning.breathing, value: null } } })
    const card = host.querySelector('.night-grp')?.closest('.card')!
    const labels = [...card.querySelectorAll('.figure-row-label')].map((el) => el.textContent)
    expect(labels).toEqual(['Resting heart rate', 'HRV', 'Oxygen (SpO2)', 'Skin temperature', 'Sleeping heart-rate dip'])
  })

  it('hides the whole card when the morning has nothing at all', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      morning: {
        recovery: { ...page.morning.recovery, index: { ...page.morning.recovery.index, value: null, asOfDate: null }, band: null },
        restingHeartRate: { ...page.morning.restingHeartRate, value: null, standing: null, judged: null },
        hrv: { ...page.morning.hrv, value: null, standing: null, judged: null },
        breathing: { ...page.morning.breathing, value: null, standing: null, judged: null },
        spo2: { ...page.morning.spo2, value: null, standing: null, judged: null },
        skinTemperature: { ...page.morning.skinTemperature, value: null, standing: null, judged: null },
        skinTemperatureDeviation: null,
        heartRateDip: { ...page.morning.heartRateDip, value: null, standing: null, judged: null },
      },
      morningSummary: { outside: 0, of: 0 },
    })
    expect(host.querySelector('.night-grp')).toBeNull()
  })
})

describe('the night page\'s morning summary and heart-rate dip', () => {
  const morningCard = (host: ParentNode) => host.querySelector('.night-grp')?.closest('.card')
  // The summary is the card's first line under its label, a verdict line without a tone.
  const summary = (host: ParentNode) => morningCard(host)?.querySelector('.label ~ .detail-verdict')
  const none = <F extends { value: number | null }>(f: F) => ({ ...f, value: null, standing: null, judged: null })
  const dipRow = (host: ParentNode) => [...morningCard(host)!.querySelectorAll('.figure-row')].at(-1)!
  /** The fixture with HRV above its usual (higher is better) and breathing below it (neutral). */
  function twoOutside(): NightPageData {
    const page = nightPageFixture()
    return {
      ...page,
      morningSummary: { outside: 3, of: 6 },
      morning: {
        ...page.morning,
        hrv: { ...page.morning.hrv, value: 61, standing: 'above', judged: 'better' },
        breathing: { ...page.morning.breathing, value: 12.1, standing: 'below', judged: null },
      },
    }
  }

  it('opens the card with how many of the morning\'s figures sat outside their usual, naming each', async () => {
    const host = await mount(nightPageFixture())
    const line = summary(host)
    expect(line?.textContent).toBe('Overnight 1 of 6 outside your usual range: skin temperature higher · heart rate, HRV, heart-rate dip, oxygen and breathing within')
    // The line takes no tone; only the outside name does, in the figure's own (neutral: is-out).
    expect(line?.className).toBe('detail-verdict')
    expect([...line!.querySelectorAll('.night-summary-name')].map((el) => [el.textContent, el.className]))
      .toEqual([['skin temperature higher', 'night-summary-name is-out']])
    // Before the ring and the rows.
    expect(line?.nextElementSibling?.classList.contains('night-grp')).toBe(true)
  })

  // The tie between core's counted list and the sentence's named one: the numbers core sends are
  // the names the sentence gives, split into the coloured and the plain.
  async function expectCounted(page: NightPageData) {
    const counted = morningSummaryOfMorning(page.morning)
    const line = summary(await mount({ ...page, morningSummary: counted }))!
    const outsideNames = line.querySelectorAll('.night-summary-name').length
    const withinHalf = line.textContent!.split(' · ')[1] ?? ''
    const withinNames = withinHalf.replace(/^.*?: ?/, '').replace(/ within$/, '').split(/, | and /).filter(Boolean).length
    expect(outsideNames).toBe(counted.outside)
    expect(outsideNames + withinNames).toBe(counted.of)
  }

  it('names as many figures as core counted, the outside ones coloured', () => expectCounted(nightPageFixture()))

  it('names as many figures as core counted with three outside', () => expectCounted(twoOutside()))

  it('joins two outside names with "and", and in Dutch "en"', async () => {
    const page = twoOutside()
    const hrv = { ...page.morning.hrv, standing: 'within' as const, judged: null }
    const mutated = { ...page, morning: { ...page.morning, hrv } }
    const host = await mount({ ...mutated, morningSummary: morningSummaryOfMorning(mutated.morning) })
    expect(summary(host)?.textContent).toContain(': breathing lower and skin temperature higher · ')
    const nl = await mount({ ...mutated, morningSummary: morningSummaryOfMorning(mutated.morning) }, 'nl')
    expect(summary(nl)?.textContent).toContain(': ademhaling lager en huidtemperatuur hoger · ')
  })

  it('words the summary in Dutch', async () => {
    const host = await mount(nightPageFixture(), 'nl')
    expect(summary(host)?.textContent).toBe('\'s Nachts 1 van 6 buiten je gebruikelijke bereik: huidtemperatuur hoger · hartslag, HRV, hartslagdaling, zuurstof en ademhaling binnen')
  })

  it('names every outside figure with its direction and tone, in the mockup\'s order', async () => {
    const host = await mount(twoOutside())
    expect(summary(host)?.textContent).toBe('Overnight 3 of 6 outside your usual range: HRV higher, breathing lower and skin temperature higher · heart rate, heart-rate dip and oxygen within')
    expect([...summary(host)!.querySelectorAll('.night-summary-name')].map((el) => [el.textContent, el.className])).toEqual([
      ['HRV higher', 'night-summary-name better'],
      ['breathing lower', 'night-summary-name is-out'],
      ['skin temperature higher', 'night-summary-name is-out'],
    ])
  })

  it('names them in Dutch, "hoger" and "lager"', async () => {
    const host = await mount(twoOutside(), 'nl')
    expect(summary(host)?.textContent).toBe('\'s Nachts 3 van 6 buiten je gebruikelijke bereik: HRV hoger, ademhaling lager en huidtemperatuur hoger · hartslag, hartslagdaling en zuurstof binnen')
  })

  it('leaves a figure the server did not judge out of both lists', async () => {
    const page = nightPageFixture()
    const spo2 = { ...page.morning.spo2, standing: null, judged: null }
    const host = await mount({ ...page, morningSummary: { outside: 1, of: 5 }, morning: { ...page.morning, spo2 } })
    expect(summary(host)?.textContent).toBe('Overnight 1 of 5 outside your usual range: skin temperature higher · heart rate, HRV, heart-rate dip and breathing within')
  })

  it('drops the within half when every judged figure was outside', async () => {
    const page = nightPageFixture()
    const unjudged = { standing: null, judged: null }
    const host = await mount({
      ...page,
      morningSummary: { outside: 1, of: 1 },
      morning: {
        ...page.morning, restingHeartRate: { ...page.morning.restingHeartRate, ...unjudged }, hrv: { ...page.morning.hrv, ...unjudged },
        breathing: { ...page.morning.breathing, ...unjudged }, spo2: { ...page.morning.spo2, ...unjudged },
        heartRateDip: { ...page.morning.heartRateDip, ...unjudged },
      },
    })
    expect(summary(host)?.textContent).toBe('Overnight 1 of 1 outside your usual range: skin temperature higher')
  })

  it('says all of them were within when none was outside', async () => {
    const host = await mount({ ...nightPageFixture(), morningSummary: { outside: 0, of: 5 } })
    expect(summary(host)?.textContent).toBe('Overnight all 5 within your usual range')
  })

  it('says all of them were within in Dutch too', async () => {
    const host = await mount({ ...nightPageFixture(), morningSummary: { outside: 0, of: 5 } }, 'nl')
    expect(summary(host)?.textContent).toBe('\'s Nachts alle 5 binnen je gebruikelijke bereik')
  })

  it('leaves the summary out when nothing on the morning was judged', async () => {
    const host = await mount({ ...nightPageFixture(), morningSummary: { outside: 0, of: 0 } })
    expect(morningCard(host)).not.toBeNull()
    expect(summary(host)).toBeNull()
    expect(morningCard(host)?.textContent).not.toContain('usual range')
  })

  it('reads the dip as a percent, last, with the two readings it is taken from', async () => {
    const row = dipRow(await mount(nightPageFixture()))
    expect(text(row, '.figure-row-label')).toBe('Sleeping heart-rate dip')
    expect(text(row, '.figure-row-value')).toBe('13 %')
    expect(text(row, '.figure-row-note')).toBe('lowest 47 bpm against resting heart rate 54 bpm')
    // A note judges nothing, so it never takes the verdict's tone.
    expect(row.querySelector('.figure-row-note')?.className).toBe('figure-row-note')
  })

  it('reads the dip in Dutch', async () => {
    const row = dipRow(await mount(nightPageFixture(), 'nl'))
    expect(text(row, '.figure-row-label')).toBe('Hartslagdaling in slaap')
    expect(text(row, '.figure-row-note')).toBe('laagste 47 bpm tegenover rusthartslag 54 bpm')
  })

  it('leaves the dip\'s note out when the night has no lowest heart rate', async () => {
    const page = nightPageFixture()
    const heartRate = { ...page.traces.heartRate, stat: { ...page.traces.heartRate.stat, lowest: null } }
    const row = dipRow(await mount({ ...page, traces: { ...page.traces, heartRate } }))
    expect(text(row, '.figure-row-label')).toBe('Sleeping heart-rate dip')
    expect(row.querySelector('.figure-row-note')).toBeNull()
  })

  it('leaves the dip\'s note out without a resting heart rate', async () => {
    const page = nightPageFixture()
    const row = dipRow(await mount({ ...page, morning: { ...page.morning, restingHeartRate: none(page.morning.restingHeartRate) } }))
    expect(text(row, '.figure-row-label')).toBe('Sleeping heart-rate dip')
    expect(row.querySelector('.figure-row-note')).toBeNull()
  })

  it('says the dip under the heart-rate trace\'s lowest too', async () => {
    const reading = { sourceId: 'watch', utcMs: Date.UTC(2026, 8, 6, 1, 0), min: 47, mean: 52, max: 58, n: 1, excluded: false }
    const host = await mount(nightPageFixture(), 'nl', undefined, [reading])
    await pumpUntil(() => host.querySelector('.night-trace-summary') !== null, 'the heart-rate row to draw')
    expect([...host.querySelectorAll('.night-trace-summary')].map((el) => el.textContent))
      .toEqual(['laagste 47\u00a0bpm om 05:00', '13\u00a0% onder je rusthartslag'])
  })

  it('says no dip under the heart-rate trace when the lowest sat at or above the resting rate', async () => {
    const page = nightPageFixture()
    const reading = { sourceId: 'watch', utcMs: Date.UTC(2026, 8, 6, 1, 0), min: 47, mean: 52, max: 58, n: 1, excluded: false }
    for (const value of [0, -4]) {
      const heartRateDip = { ...page.morning.heartRateDip, value }
      const host = await mount({ ...page, morning: { ...page.morning, heartRateDip } }, 'en', undefined, [reading])
      await pumpUntil(() => host.querySelector('.night-trace-summary') !== null, 'the heart-rate row to draw')
      expect(host.querySelectorAll('.night-trace-summary')).toHaveLength(1)
    }
  })

  it('says no dip under the heart-rate trace when the night has none', async () => {
    const page = nightPageFixture()
    const reading = { sourceId: 'watch', utcMs: Date.UTC(2026, 8, 6, 1, 0), min: 47, mean: 52, max: 58, n: 1, excluded: false }
    const host = await mount({ ...page, morning: { ...page.morning, heartRateDip: none(page.morning.heartRateDip) } }, 'en', undefined, [reading])
    await pumpUntil(() => host.querySelector('.night-trace-summary') !== null, 'the heart-rate row to draw')
    expect(host.querySelectorAll('.night-trace-summary')).toHaveLength(1)
  })

  it('gives no other morning row a note', async () => {
    const host = await mount(nightPageFixture())
    expect(morningCard(host)!.querySelectorAll('.figure-row-note')).toHaveLength(1)
  })

  it('colours the dip by the server\'s judgement', async () => {
    const page = nightPageFixture()
    const heartRateDip = { ...page.morning.heartRateDip, value: 7, standing: 'below' as const, judged: 'worse' as const }
    const row = dipRow(await mount({ ...page, morning: { ...page.morning, heartRateDip } }))
    expect(text(row, '.figure-row-label')).toBe('Sleeping heart-rate dip')
    expect(row.querySelector('.figure-row-verdict')?.className).toBe('figure-row-verdict worse')
  })

  it('leaves the dip out when the night has none', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, morning: { ...page.morning, heartRateDip: none(page.morning.heartRateDip) } })
    expect(morningCard(host)?.textContent).not.toContain('Sleeping heart-rate dip')
    expect(morningCard(host)?.querySelectorAll('.figure-row')).toHaveLength(5)
  })

  it('keeps the card for a dip alone', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      morning: {
        ...page.morning,
        recovery: { ...page.morning.recovery, index: { ...page.morning.recovery.index, value: null, asOfDate: null }, band: null },
        restingHeartRate: none(page.morning.restingHeartRate), hrv: none(page.morning.hrv), breathing: none(page.morning.breathing),
        spo2: none(page.morning.spo2), skinTemperature: none(page.morning.skinTemperature), skinTemperatureDeviation: null,
      },
    })
    expect([...morningCard(host)!.querySelectorAll('.figure-row-label')].map((el) => el.textContent)).toEqual(['Sleeping heart-rate dip'])
  })
})

describe('the night page\'s stage timing', () => {
  const block = (host: ParentNode) => host.querySelector('.detail-legend + .detail-rows')
  // Each timing row as [label, value, verdict], read cell by cell.
  const timing = (host: ParentNode) => [...(block(host)?.querySelectorAll('.figure-row') ?? [])].map((row) => [
    text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
  ])
  const notes = (host: ParentNode) => [...(block(host)?.querySelectorAll('.figure-row-note') ?? [])].map((el) => el.textContent)
  const none = <F extends { value: number | null }>(f: F) => ({ ...f, value: null, standing: null, judged: null })

  it('reads when deep and REM sleep began and how many cycles there were, under the legend', async () => {
    const host = await mount(nightPageFixture())
    expect(timing(host)).toEqual([
      ['First deep sleep', '52\u00a0min', 'within your usual 25 – 65\u00a0min'],
      ['First REM', '2h\u00a055m', 'above your usual 1h\u00a010m – 2h\u00a000m'],
      ['Sleep cycles', '1', 'below your usual 2 – 4'],
    ])
    // Under each, when it began at the night's own clock, and what one cycle is.
    expect(notes(host)).toEqual([
      'after falling asleep, at 01:00', 'after falling asleep, at 03:03', 'one cycle: light, deep and REM, about 90 min',
    ])
    // Three across, inside the night card. All three are neutral, so never better or worse: a row
    // outside its usual only takes the outside-usual colour (verdictTone).
    expect(block(host)?.getAttribute('data-columns')).toBe('3')
    expect(block(host)?.closest('.card')?.querySelector('.label')?.textContent).toBe('The night')
    expect([...block(host)!.querySelectorAll('.figure-row-verdict')].map((v) => v.className))
      .toEqual(['figure-row-verdict', 'figure-row-verdict is-out', 'figure-row-verdict is-out'])
  })

  it('words the timing in Dutch', async () => {
    const host = await mount(nightPageFixture(), 'nl')
    expect(timing(host).map(([label, value]) => [label, value])).toEqual([
      ['Eerste diepe slaap', '52\u00a0min'], ['Eerste REM', '2u\u00a055m'], ['Slaapcycli', '1'],
    ])
    expect(notes(host)).toEqual([
      'na het inslapen, om 01:00', 'na het inslapen, om 03:03', 'een cyclus: licht, diep en REM, ongeveer 90 min',
    ])
  })

  // Fitbit cuts its stages on the half minute. The table counted each stage from a bed time already
  // rounded, so on such a night a stage on the hour read a minute past it.
  it('lists a stage at the minute it came, on a night that began on the half minute', async () => {
    const page = nightPageFixture()
    const night = { ...page.night!, startMs: page.night!.startMs + 30_000 }
    const host = await mount({ ...page, night })
    const deep = [...host.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
      .find((cells) => cells[2] === 'Deep')
    expect(deep?.[0]).toBe('01:00')
    expect(notes(host)[0]).toBe('after falling asleep, at 01:00')
  })

  it('names a stage that began on the half minute at the minute the table lists it', async () => {
    const page = nightPageFixture()
    const stageTiming = { ...page.stageTiming, firstDeepAtMs: page.stageTiming.firstDeepAtMs! + 30_000 }
    const host = await mount({ ...page, stageTiming })
    expect(notes(host)[0]).toBe('after falling asleep, at 01:01')
  })

  it('runs the stages to the night\'s end, where its traces end, when the last stage stops short of it', async () => {
    const page = nightPageFixture()
    const night = { ...page.night!, endMs: page.night!.endMs + 20 * 60_000 }
    const host = await mount({ ...page, night })
    const chart = host.querySelector<HTMLDivElement>('[role="img"][aria-label="The night"]')!
    const [axis] = (echarts.getInstanceByDom(chart)!.getOption() as { xAxis: { min: number, max: number }[] }).xAxis
    expect(axis!.max - axis!.min).toBe((night.endMs - night.startMs) / 60_000)
  })

  it('leaves a first row\'s clock out when the server sent no instant for it', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, stageTiming: { ...page.stageTiming, firstRemAtMs: null } })
    expect(notes(host)).toEqual(['after falling asleep, at 01:00', 'one cycle: light, deep and REM, about 90 min'])
  })

  it('says there is no usual yet for a timing row with none', async () => {
    const page = nightPageFixture()
    const cycles = { ...page.stageTiming.cycles, baseline: null, standing: null, judged: null }
    const host = await mount({ ...page, stageTiming: { ...page.stageTiming, cycles } })
    expect(timing(host)[2]).toEqual(['Sleep cycles', '1', 'no usual yet'])
  })

  it('leaves out a timing row the night has none for, and only that one', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, stageTiming: { ...page.stageTiming, firstRem: none(page.stageTiming.firstRem) } })
    expect(timing(host).map(([label]) => label)).toEqual(['First deep sleep', 'Sleep cycles'])
  })

  it('leaves the whole block out on a classic night, which has no timing', async () => {
    const page = nightPageFixture()
    const { firstDeep, firstRem, cycles } = page.stageTiming
    const host = await mount({ ...page, stageTiming: { firstDeep: none(firstDeep), firstRem: none(firstRem), cycles: none(cycles), firstDeepAtMs: null, firstRemAtMs: null } })
    expect(host.querySelector('.detail-legend')).not.toBeNull()
    expect(host.querySelector('.detail-legend ~ .detail-rows')).toBeNull()
    expect(host.textContent).not.toContain('First deep sleep')
  })
})

describe('the night page\'s more about the sleep', () => {
  it('draws every remaining figure with its own verdict, in the mockup\'s order', async () => {
    const host = await mount(nightPageFixture())
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'More about the sleep')!
    const rows = [...card.querySelectorAll('.figure-row')].map((row) => [
      text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '', text(row, '.figure-row-verdict') ?? '',
    ])
    expect(rows).toEqual([
      ['Light sleep', '3h\u00a029m', 'within your usual 3h\u00a000m – 4h\u00a000m'],
      ['Awake in bed', '0h\u00a025m', 'within your usual 0h\u00a010m – 0h\u00a040m'],
      ['Time in bed', '7h\u00a001m', 'within your usual 6h\u00a000m – 8h\u00a020m'],
      ['Wake time', '07:09', 'within your usual 06:30 – 07:30'],
      ['Time to fall asleep', '12\u00a0min', 'within your usual 5 – 20\u00a0min'],
      ['Times woken', '14', 'within your usual 8 – 18'],
      ['Minutes after waking', '4\u00a0min', 'within your usual 0 – 10\u00a0min'],
      ['Naps', 'none', 'within your usual 0 – 1'],
    ])
    expect(card.querySelectorAll('.figure-row-bar')).toHaveLength(rows.length)
  })

  it('words a usual that is one value rather than a range as that value', async () => {
    const page = nightPageFixture()
    const napCount = { ...page.figures.napCount, baseline: { center: 0, low: 0, high: 0, thin: false } }
    const host = await mount({ ...page, figures: { ...page.figures, napCount } })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'More about the sleep')!
    expect(text(card, '.figure-row:last-child .figure-row-verdict')).toBe('your usual 0')
  })

  it('reads the naps row as its minutes once there was at least one', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      figures: { ...page.figures, napCount: { ...page.figures.napCount, value: 1 }, napMinutes: { ...page.figures.napMinutes, value: 22, standing: 'within' } },
    })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'More about the sleep')!
    expect(text(card, '.figure-row:last-child .figure-row-value')).toBe('0h\u00a022m')
  })

  it('leaves out a figure the night has no reading for, and only that one', async () => {
    const host = await mount(withBlankFigures(nightPageFixture(), ['light', 'awakenings']))
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'More about the sleep')!
    const labels = [...card.querySelectorAll('.figure-row-label')].map((el) => el.textContent)
    expect(labels).toEqual(['Awake in bed', 'Time in bed', 'Wake time', 'Time to fall asleep', 'Minutes after waking', 'Naps'])
  })

  it('leaves out the whole card when nothing on it has a reading', async () => {
    const host = await mount(withBlankFigures(nightPageFixture(), [
      'light', 'awake', 'inBed', 'waketime', 'minutesToFallAsleep', 'awakenings', 'minutesAfterWakeUp', 'napCount',
    ]))
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'More about the sleep')
    expect(card).toBeUndefined()
  })
})

describe('the night page\'s day before it', () => {
  it('draws the mood, the chips with their counts, the note, steps, active minutes and the workout', async () => {
    const host = await mount(nightPageFixture())
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'That day')!
    // The shared side layout (SideCard): which day in the narrow column, the rows beside it.
    expect(text(card, '.detail-side > .detail-side-caption')).toBe('Saturday, September 5, the day before this night')
    // The face itself is decorative (aria-hidden): the word beside it is what a screen reader
    // announces, and this asserts the word is present rather than assuming the face's own markup.
    expect(card.querySelector('.day-log-mood [aria-hidden="true"]')).not.toBeNull()
    expect(card.querySelector('.day-log-mood-word')?.textContent).toBe('Good')
    // The fixture's only counted kind, alcohol, was tapped twice, so its chip carries the count;
    // a chip for a kind tapped once would carry none (the brief's own "count shown when > 1").
    expect([...card.querySelectorAll('.day-log-chip')].map((chip) => chip.textContent)).toEqual(['Alcohol ×2'])
    expect(card.querySelector('.day-log-note')?.textContent).toBe('“Birthday, home late.”')
    const rows = [...card.querySelectorAll('.figure-row')].map((row) => [
      text(row, '.figure-row-label') ?? '', text(row, '.figure-row-value') ?? '',
    ])
    expect(rows[0]).toEqual(['Steps', '11,240'])
    expect(rows[1]).toEqual(['Active minutes', '48\u00a0min'])
    expect(text(card, '.figure-row:nth-child(2) .figure-row-verdict')).toBe('within your usual 25 – 60\u00a0min')
    expect(rows).toHaveLength(2)
    // The workouts are the dashboard's own rows (TodayWorkouts, SessionRow underneath) under this
    // card's word for them, not a copy borrowing the figure rows' classes.
    expect(text(card, '.today-workouts > .label')).toBe('Workouts')
    const workoutLink = card.querySelector<HTMLAnchorElement>('.today-workouts a.session-row-link')
    expect(text(workoutLink!, '.session-row-type')).toBe('Biking')
    expect(text(workoutLink!, '.session-row-duration')).toBe('52\u00a0min')
    expect(workoutLink?.getAttribute('href')).toBe('/activity/w1')
  })

  it('shows the workout\'s average heart rate when its metricsSummary carries one', async () => {
    const page = nightPageFixture()
    // The stored provider shape (workoutSummary.ts's own comment on it): metricsSummary is a
    // nested object, and averageHeartRateBeatsPerMinute arrives as a string there, not a number -
    // the fixture's own plain `attrs: { averageHeartRate: 131 }` is not a shape workoutSummary
    // reads at all, which is exactly why this never showed against that fixture on its own.
    const host = await mount({
      ...page,
      day: {
        ...page.day,
        workouts: [{
          ...page.day.workouts[0]!,
          attrs: { exerciseType: 'BIKING', metricsSummary: { averageHeartRateBeatsPerMinute: '131' } },
        }],
      },
    })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'That day')!
    expect(text(card, '.session-row-stats')).toBe('131\u00a0bpm')
  })

  it('shows a chip with no count for a kind tapped only once', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, log: { ...page.log, counts: { alcohol: 1 } } })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'That day')!
    expect([...card.querySelectorAll('.day-log-chip')].map((chip) => chip.textContent)).toEqual(['Alcohol'])
  })

  it('hides the whole card when the day has no log, no figures and no workout', async () => {
    const page = nightPageFixture()
    const host = await mount({
      ...page,
      day: {
        ...page.day,
        steps: { ...page.day.steps, value: null, standing: null, judged: null },
        activeMinutes: { ...page.day.activeMinutes, value: null, standing: null, judged: null },
        workouts: [],
      },
      log: { ...page.log, mood: null, counts: {}, note: null },
    })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'That day')
    expect(card).toBeUndefined()
  })
})

describe('the night page\'s about fold', () => {
  it('holds the session list and the excluded-sessions notice, closed by default', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, night: { ...page.night, sessionIds: ['s1'], excludedSessions: ['s2'] } })
    const card = [...host.querySelectorAll('.card')].find((c) => c.querySelector('.label')?.textContent === 'About this night')!
    const details = card.querySelector('details.detail-about')
    // happy-dom does not hide a closed <details>' own children, so this asserts the `open`
    // attribute itself rather than visibility (this file's own comment on why, task 7's brief).
    expect(details?.hasAttribute('open')).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe('Details')
    expect(details?.querySelectorAll('.night-session')).toHaveLength(2)
    expect(details?.textContent).toContain('1 sleep session excluded from this night')
    // The one line that says what is folded away, in place of the long basis sentence.
    expect(text(card, '.detail-about-line')).toBe('One recording from watch · no naps · exclude or add a note')
    expect(card.querySelector('.basis')).toBeNull()
  })

  it('counts the recordings and the naps in its line', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, night: { ...page.night, sessionIds: ['s1', 's2'], naps: [Date.UTC(2026, 8, 6, 12, 30)] } })
    expect(text(host, '.detail-about-line')).toBe('2 recordings from watch · one nap · exclude or add a note')
  })
})

describe('the night page\'s charts', () => {
  // Every chart on the page has a name and a description that resolves to words; the recovery
  // ring alone carries its whole statement in its own aria-label.
  it('each point at a description that says something', async () => {
    const host = await mount(nightPageFixture())
    const charts = [...host.querySelectorAll('.detail-page [role="img"]')].filter((el) => !el.classList.contains('score-ring'))
    expect(charts.length).toBeGreaterThan(0)
    for (const chart of charts) {
      const id = chart.getAttribute('aria-describedby')
      expect(id, chart.getAttribute('aria-label') ?? '').not.toBeNull()
      expect(document.getElementById(id!)?.textContent?.trim(), chart.getAttribute('aria-label') ?? '').toBeTruthy()
    }
  })
})

describe('the night page without a night', () => {
  it('says no night was recorded on a date the server has none for', async () => {
    const host = await mount(null)
    expect(host.innerHTML).toContain('No night recorded')
    expect(host.querySelector('.detail-hero')).toBeNull()
  })

  it('offers a retry, not "no night", when the read fails for any other reason', async () => {
    const host = await mount(null, 'en', { status: 500, body: { error: { code: 'internal', message: 'boom' } } })
    expect(host.innerHTML).not.toContain('No night recorded')
    expect(host.querySelector('.card button')?.textContent).toBe('Try again')
    expect(host.querySelector('.detail-hero')).toBeNull()
  })

  // Excluding a night's only recording leaves no night, and the button that asked for it goes with it.
  it('takes the focus to the message when the night goes while the reader is on it', async () => {
    const host = await mount(nightPageFixture())
    act(() => { host.querySelector<HTMLButtonElement>('.night-session button')!.click() })
    const reason = host.querySelector<HTMLInputElement>('.annotate-panel input')!
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(reason, 'strap fell off')
    act(() => { reason.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => { host.querySelector<HTMLButtonElement>('.annotate-panel button[type="submit"]')!.click() })
    await pumpUntil(() => host.innerHTML.includes('No night recorded'), 'the night to go')
    expect(document.activeElement?.textContent).toContain('No night recorded')
  })

  it('takes no focus on a date that never had one', async () => {
    await mount(null)
    expect(document.activeElement).toBe(document.body)
  })

  // A missing night is not a dead end: the header is still there, titled with the date asked for,
  // its arrows disabled (nothing names the neighbours) and the way back to every night live.
  it('keeps the header, titled with the date asked for, with the way back', async () => {
    for (const night of [undefined, { status: 500, body: { error: { code: 'internal', message: 'boom' } } }]) {
      const host = await mount(null, 'en', night)
      expect(text(host, '.dash-header h1')).toBe('Sunday, September 6')
      expect(button(host, 'Previous night')!.disabled).toBe(true)
      expect(button(host, 'Next night')!.disabled).toBe(true)
      expect(host.querySelector('.dash-header a.day-nav-back')?.getAttribute('href')).toBe('/sleep')
      // The line's place is kept, empty and out of the accessibility tree, so the header is as tall
      // as a loaded page's and the card sits the same gap below it in every state.
      const line = host.querySelector('.dash-heading > p.dash-date')
      expect(line?.textContent).toBe('\u00a0')
      expect(line?.getAttribute('aria-hidden')).toBe('true')
      act(() => { root!.unmount() })
      root = createRoot(container!)
      restoreFetch?.()
    }
  })
})

describe('the night page\'s verdict colours', () => {
  // The dashboard's rule (verdictTone): a bedtime is judged neither way, so outside its usual it
  // takes the "outside usual" colour and says later or earlier, as the night card does.
  it('marks a bedtime outside its usual as later than usual, in the outside-usual colour', async () => {
    const page = nightPageFixture()
    const bedtime = { ...page.figures.bedtime, value: 50, standing: 'above' as const, judged: null }
    const host = await mount({ ...page, figures: { ...page.figures, bedtime } })
    const row = [...host.querySelectorAll('.detail-minis .figure-row')].find((r) => text(r, '.figure-row-label') === 'Bedtime')!
    expect(text(row, '.figure-row-verdict')).toBe('later than your usual 23:30 – 00:20')
    expect(row.querySelector('.figure-row-verdict')?.className).toBe('figure-row-verdict is-out')
  })
})

describe('the night page on a phone', () => {
  const realMatchMedia = window.matchMedia.bind(window)
  beforeEach(() => {
    window.matchMedia = ((query: string) => {
      if (query !== PHONE_MEDIA_QUERY) return realMatchMedia(query)
      return {
        matches: true, media: query, onchange: null,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
      } as unknown as MediaQueryList
    }) as typeof window.matchMedia
  })
  afterEach(() => { window.matchMedia = realMatchMedia as typeof window.matchMedia })

  // The dashboard's header rule: the short date, so the title stays on one line beside the buttons.
  it('titles the night with the short date, as the dashboard titles a past day', async () => {
    const host = await mount(nightPageFixture())
    expect(text(host, '.dash-header h1')).toBe('Sun, Sep 6')
  })
})

describe('the night page on a night the offset changed', () => {
  const START = Date.UTC(2026, 9, 24, 21, 0)
  const CHANGE = Date.UTC(2026, 9, 25, 1, 0)
  const END = Date.UTC(2026, 9, 25, 6, 0)
  /** 23:00 at +120 to 07:00 at +60, its first REM an hour after the change. */
  function changed(offsetChangeAtMs: number | null): NightPageData {
    const page = nightPageFixture()
    return {
      ...page,
      night: {
        ...page.night, localDate: '2026-10-25', startMs: START, endMs: END,
        startOffsetMinutes: 120, endOffsetMinutes: 60, offsetChangeAtMs,
        segments: [
          { stage: 'DEEP', startMs: START, endMs: CHANGE + 3_600_000 },
          { stage: 'REM', startMs: CHANGE + 3_600_000, endMs: END },
        ],
      },
      stageTiming: { ...page.stageTiming, firstDeepAtMs: START, firstRemAtMs: CHANGE + 3_600_000 },
    }
  }
  const stageRows = (host: ParentNode) => [...host.querySelectorAll('table')][0]!.querySelectorAll('tbody tr')
  const spans = (host: ParentNode) => [...stageRows(host)].map((row) => [...row.children].slice(0, 2).map((c) => c.textContent))
  const card = (host: ParentNode) => host.querySelector('.detail-legend')!.parentElement!
  const zoneNote = (host: ParentNode) => [...host.querySelectorAll('p')].map((p) => p.textContent)
    .find((words) => words?.startsWith('The time zone changed'))

  it('agrees with the wake time in the stage table and in the stage notes', async () => {
    const host = card(await mount(changed(CHANGE)))
    expect(spans(host)).toEqual([['23:00', '03:00'], ['03:00', '07:00']])
    expect(host.textContent).toContain('after falling asleep, at 23:00')
    expect(host.textContent).toContain('after falling asleep, at 03:00')
    expect(zoneNote(host)).toBeUndefined()
  })

  // A flight: the wake time above is in the zone the person woke in and the stages are not, so the
  // card says so rather than leaving the two to disagree.
  it('keeps a travel night at its start offset, and says so', async () => {
    const host = card(await mount(changed(null)))
    expect(spans(host)).toEqual([['23:00', '04:00'], ['04:00', '08:00']])
    expect(zoneNote(host))
      .toBe('The time zone changed during this night, but the moment was not recorded. Times in this card are in the zone the night began in.')
  })

  it('says nothing about a time zone on an ordinary night', async () => {
    const page = nightPageFixture()
    const host = await mount({ ...page, night: { ...page.night, offsetChangeAtMs: null } })
    expect(zoneNote(host)).toBeUndefined()
  })
})
