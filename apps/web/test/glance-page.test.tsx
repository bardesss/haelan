// @vitest-environment happy-dom
// happy-dom: every case here mounts the Dashboard for real and lets its query settle. The
// card-level cases that used to open this file went with GlanceCard; each redesigned card is held
// on its own in dashboard-cards.test.tsx, and this file keeps what only the assembled page can show.
import { describe, it, expect, afterEach, beforeEach, onTestFinished, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { act } from 'react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Dashboard } from '../src/pages/Dashboard.js'
import { I18nProvider } from '../src/i18n/index.js'
import { limitLinks, navigate } from '../src/router.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { CHART_VARS } from '../src/charts/tokens.js'
import type { Session } from '../src/auth/session.js'
import type { Glance, GlanceFigure, WorthNoting } from '../src/data/useGlance.js'
import type { WorkoutSession } from '../src/data/useSessions.js'
import type { ActivityDay } from '../src/data/useActivityDay.js'
import { glanceBody, glanceFigure, glanceLog } from './glanceFixture.js'
import { activityDayBody } from './activityDayFixture.js'
import { flush } from './flush.js'

// happy-dom applies no stylesheet, so echarts.init's effect throws "missing chart token" without
// this, the same setup every other file mounting a chart for real carries.
for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')

const TODAY = '2026-09-23'

const PERSON: Session = {
  personId: 'p1', displayName: 'Test', username: 'test', isAdmin: false, timezone: 'Europe/Amsterdam', effectiveTimezone: 'Europe/Amsterdam', currentTimezone: null, followPhoneZone: true, birthDate: null, sex: null,
  sleepTargetMinutes: 480, sleepUseBaseline: true,
 quickLogEnabled: true,
  connected: true, credentialsUnreadable: false, baseUrl: 'http://localhost:4235',
}

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  window.history.replaceState(null, '', '/')
  // The greeting reads the clock: 09:40 UTC is 11:40 in Amsterdam, a morning. Only Date is faked,
  // so React Query's timers and flush's own waits still run.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.UTC(2026, 8, 23, 9, 40))
})

afterEach(() => {
  vi.useRealTimers()
  act(() => { root?.unmount() })
  container?.remove()
  container = null
  root = null
})

/**
 * Answers /glance with `body` (or a 500 when `status` says so), /sources with one named watch for
 * the heart rate trace's legend, and records every URL asked for, so a test can hold the page to
 * the one read it claims to make.
 */
function stubFetch(body: Glance, seen: string[], status = 200, activity: ActivityDay | null = activityDayBody()): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    seen.push(url)
    const json = (value: unknown, code = 200) =>
      new Response(JSON.stringify(value), { status: code, headers: { 'content-type': 'application/json' } })
    if (url.includes('/glance/calendar')) {
      // Every day of September to the 23rd has data, so the Dutch past-day case can open the calendar.
      const days = Array.from({ length: 23 }, (_, i) => ({ localDate: `2026-09-${String(i + 1).padStart(2, '0')}`, sleep: 'within', steps: 'below' }))
      return json({ month: '2026-09', firstDay: '2026-09-01', days })
    }
    if (url.includes('/glance')) return status === 200 ? json(body) : json({ error: 'internal' }, status)
    if (url.includes('/activity/day/')) return activity === null ? json({ error: 'internal' }, 500) : json(activity)
    if (url.includes('/sources')) return json({ items: [] })
    return json({})
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

async function mountPage(body: Glance = glanceBody(), o: { lng?: string, status?: number, activity?: ActivityDay | null } = {}): Promise<{ seen: string[], client: QueryClient, restore: () => void }> {
  const seen: string[] = []
  const restore = stubFetch(body, seen, o.status, o.activity)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), PERSON)
  const tree: ReactNode = (
    <I18nProvider lng={o.lng ?? 'en'}><QueryClientProvider client={client}><Dashboard /></QueryClientProvider></I18nProvider>
  )
  act(() => { root!.render(tree) })
  await flush(client, () => container!.innerHTML)
  return { seen, client, restore }
}

/** A run this morning, 08:00-08:45 in Amsterdam, as the glance's `day.workouts` carries one. */
const TODAY_RUN: WorkoutSession = {
  id: 'run1', sourceId: 'watch',
  startMs: Date.UTC(2026, 8, 23, 6, 0), endMs: Date.UTC(2026, 8, 23, 6, 45),
  startOffsetMinutes: 120, endOffsetMinutes: 120, localDate: TODAY,
  attrs: { exerciseType: 'RUNNING', metricsSummary: { caloriesKcal: 412 } },
  excluded: false, excludeReason: null, sources: ['watch'], alternateIds: [],
}


const cards = (): Element[] => [...container!.querySelectorAll('.dashboard-grid > section.card')]
const titles = (): string[] => [...container!.querySelectorAll('.dash-card-title strong')].map((el) => el.textContent ?? '')
const cardTitled = (title: string): Element | undefined =>
  cards().find((card) => card.querySelector('.dash-card-title strong')?.textContent === title)
const dateLine = (): string | null | undefined => container!.querySelector('.dash-date')?.textContent

/** A glance that holds no value at all: the page's empty state. */
function nothingBody(): Glance {
  const body = glanceBody()
  const empty = (f: GlanceFigure): GlanceFigure => ({ ...f, value: null, asOfDate: null, asOfMs: null, strip: [] })
  return {
    ...body,
    sleep: null,
    recovery: {
      ...body.recovery, band: null, missing: ['resting_heart_rate'],
      index: empty(body.recovery.index), restingHeartRate: empty(body.recovery.restingHeartRate), hrv: empty(body.recovery.hrv),
      respiratoryRate: null,
    },
    day: {
      steps: empty(body.day.steps), stepsPace: null, activeMinutes: empty(body.day.activeMinutes),
      heartRate: { points: [], asOfMs: null, staleSources: [] },
      workouts: [],
    },
  }
}

describe('the day\'s distance, energy and zone minutes', () => {
  const row = () => cardTitled('Today')?.querySelector('.dash-today-figures + .dash-minis') ?? cardTitled('That day')?.querySelector('.dash-today-figures + .dash-minis')

  it('sit in one row under steps and active minutes', async () => {
    const { restore } = await mountPage()
    try {
      expect(row()?.previousElementSibling?.className).toBe('dash-today-figures')
      expect(row()?.querySelectorAll('.dash-mini')).toHaveLength(3)
    } finally { restore() }
  })

  // The address and the cards differ while a step loads; the row belongs to the cards.
  it('are asked for the day the dashboard shows, not the one in the address', async () => {
    window.history.replaceState(null, '', '/?day=2026-09-20')
    const { seen, restore } = await mountPage({ ...glanceBody(), today: '2026-09-22', finished: true }, { activity: activityDayBody({ localDate: '2026-09-22' }) })
    try {
      expect(seen.filter((url) => url.includes('/activity/day/'))).toEqual(['/api/v1/p/p1/activity/day/2026-09-22'])
    } finally { restore() }
  })

  it('leave the rest of the card as it was when their request fails', async () => {
    const { restore } = await mountPage(glanceBody(), { activity: null })
    try {
      expect(row()).toBeUndefined()
      expect(cardTitled('Today')!.querySelector('.dash-today-figures')?.textContent).toContain('4,820')
      expect(container!.querySelector('[role="alert"]')).toBeNull()
    } finally { restore() }
  })
})

describe('the glance Dashboard', () => {
  it('greets, then draws last night beside recovery and today beside the week', async () => {
    const { restore } = await mountPage()
    try {
      const page = container!.firstElementChild!
      expect(page.className).toBe('dashboard')
      // The header (the greeting over the date and span line, the day navigator beside them), then
      // the grid, in that order.
      expect([...page.children].map((el) => [el.tagName.toLowerCase(), el.className]))
        .toEqual([['div', 'dash-header'], ['div', 'grid dashboard-grid']])
      expect([...page.querySelector('.dash-heading')!.children].map((el) => [el.tagName.toLowerCase(), el.className]))
        .toEqual([['h1', 'dash-title'], ['p', 'dash-date']])
      expect(page.querySelector('h1')?.textContent).toBe('Good morning')
      expect(titles()).toEqual(['Last night', 'Recovery', 'Today', 'This week'])
      expect(cards().map((card) => card.getAttribute('data-span'))).toEqual(['8', '4', '8', '4'])
    } finally { restore() }
  })

  it('puts no Log button in the header while the glance carries no log', async () => {
    const { restore } = await mountPage()
    try {
      expect(container!.querySelector('.day-nav .log-btn')).toBeNull()
    } finally { restore() }
  })

  it('leads the day navigator with the Log button when the glance carries a log', async () => {
    const { restore } = await mountPage({ ...glanceBody(), log: glanceLog() })
    try {
      const first = container!.querySelector('.day-nav')!.firstElementChild!
      expect([first.tagName.toLowerCase(), first.className, first.textContent]).toEqual(['button', 'button button-primary log-btn', 'Log'])
    } finally { restore() }
  })

  // The browser's clock can run ahead of the server's just after midnight. The panel's today is the
  // server's (the log's), so it opens on the glance's day and a tap goes there, not to a day the
  // server would refuse as after today.
  it('opens the Log panel on the server\'s today and taps for it when the browser\'s clock is a day ahead', async () => {
    // 00:20 on the 24th in Amsterdam, while the server's glance still says the 23rd.
    vi.setSystemTime(Date.UTC(2026, 8, 23, 22, 20))
    const { seen, client, restore } = await mountPage({ ...glanceBody(), log: glanceLog({ today: TODAY }) })
    const stubbed = globalThis.fetch
    const posted: unknown[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)))
      // The refetch after a tap reads the day log itself.
      if (String(input).includes('/quick-log/day/')) {
        seen.push(String(input))
        return new Response(JSON.stringify(glanceLog({ today: TODAY })), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return stubbed(input, init)
    }) as typeof fetch
    try {
      act(() => { container!.querySelector<HTMLButtonElement>('.log-btn')!.click() })
      const panel = document.querySelector('[data-log-panel]')!
      expect(panel.querySelector('h2')?.textContent).toBe('Log for today')
      expect(panel.querySelector('button[aria-label="Next day"]')?.getAttribute('aria-disabled')).toBe('true')
      const caffeine = [...panel.querySelectorAll<HTMLButtonElement>('.log-chip')].find((chip) => chip.textContent === 'Caffeine')!
      act(() => { caffeine.click() })
      await flush(client, () => document.body.innerHTML)
      expect(posted).toEqual([{ kind: 'caffeine', day: TODAY }])
      // Drawn from the glance's own log, with nothing asked for the browser's tomorrow.
      expect(seen.filter((url) => url.includes('/quick-log/day/2026-09-24'))).toEqual([])
    } finally { globalThis.fetch = stubbed; restore() }
  })

  it('greets by the person\'s clock, not the machine\'s', async () => {
    // 16:30 UTC is 18:30 in Amsterdam: evening there, whatever zone the test runner sits in.
    vi.setSystemTime(Date.UTC(2026, 8, 23, 16, 30))
    const { restore } = await mountPage()
    try {
      expect(container!.querySelector('h1')?.textContent).toBe('Good evening')
    } finally { restore() }
  })

  it('has no control row', async () => {
    const { restore } = await mountPage()
    try {
      expect(container!.querySelector('.controls')).toBeNull()
    } finally { restore() }
  })

  // Spec amendment 2026-09-24: no chart on a dashboard card shows the visible "show numbers"
  // control, and every chart keeps its table for assistive tech. The whole page, with the real
  // strips mounted, so a card that forgets the prop on any of its charts is caught here.
  it('shows no show-numbers control on any card, and keeps one clipped table per chart', async () => {
    const { restore } = await mountPage()
    try {
      const hosts = container!.querySelectorAll('div[role="img"]')
      // The night strip and hypnogram, recovery's strip (in the markup for the mid band, hidden by
      // CSS otherwise), today's strip and the heart rate trace.
      expect(hosts).toHaveLength(5)
      expect(container!.querySelectorAll('.chart-table-toggle')).toHaveLength(0)
      const tables = [...container!.querySelectorAll('table')]
      expect(tables).toHaveLength(hosts.length)
      for (const table of tables) {
        expect(table.className).toBe('sr-only')
        expect(table.parentElement!.className).toBe('sr-only')
      }
    } finally { restore() }
  })

  it('links the night card to the night it draws, and draws that night\'s hypnogram', async () => {
    const { restore } = await mountPage()
    try {
      const night = cards()[0]!
      expect(night.querySelector('a.card-link')?.getAttribute('href')).toBe('/sleep/night/2026-09-23')
      expect(night.querySelector('[role="img"][aria-label^="Sleep stages through the night that ended"]')).not.toBeNull()
      // The Bed pair reads the stored bedtime, -50 minutes from the wake date's midnight.
      const bed = [...night.querySelectorAll('.dash-mini')].find((d) => d.querySelector('.dash-mini-label')?.textContent === 'Bedtime')
      expect(bed?.querySelector('.dash-mini-value')?.textContent).toBe('23:10')
      // The night spans two dates, and the subtitle names both.
      expect(night.querySelector('.dash-card-title span')?.textContent).toMatch(/22.*23/)
    } finally { restore() }
  })

  // No night: recovery takes the top row to itself, wide, rather than a night card saying there
  // was nothing to say.
  it('leads with a wide recovery card when there is no night', async () => {
    const { restore } = await mountPage({ ...glanceBody(), sleep: null })
    try {
      expect(titles()).toEqual(['Recovery', 'Today', 'This week'])
      const recovery = cards()[0]!
      expect(recovery.getAttribute('data-span')).toBe('12')
      expect(recovery.querySelector('.dash-card')?.className).toBe('dash-card dash-recovery is-wide')
      expect(container!.querySelector('a[href^="/sleep"]')).toBeNull()
    } finally { restore() }
  })

  it('shows the breathing rate note only on a day the payload carries one', async () => {
    const plain = await mountPage()
    try {
      expect(cardTitled('Recovery')!.querySelector('.glance-note')).toBeNull()
    } finally { plain.restore() }
    act(() => { root!.unmount() })
    root = createRoot(container!)

    const body = glanceBody()
    body.recovery.respiratoryRate = glanceFigure({ metric: 'respiratory_rate', value: 17.2, unit: 'breaths_per_minute' })
    const elevated = await mountPage(body)
    try {
      expect(cardTitled('Recovery')!.querySelector('.glance-note')?.textContent).toMatch(/^Breathing rate 17\.2 .*, above your usual$/)
    } finally { elevated.restore() }
  })

  // The fixture's index carries baseline: null, as core always sends it, so the only words under
  // the dials are the band's.
  it('states the recovery band under the dials', async () => {
    const { restore } = await mountPage()
    try {
      expect(cardTitled('Recovery')!.querySelector('.dash-recovery-words')?.textContent).toBe('Around your usual')
    } finally { restore() }
  })

  it('says it has nothing yet, once, when the glance holds no value at all', async () => {
    const { restore } = await mountPage(nothingBody())
    try {
      // Said once, in one full-width card under the header, the night page's shape for every state.
      expect(container!.querySelectorAll('.dashboard > .grid > .card[data-span="12"] .empty')).toHaveLength(1)
      expect(container!.querySelectorAll('.card')).toHaveLength(1)
      expect(container!.querySelector('h1')?.textContent).toBe('Good morning')
      expect(container!.querySelector('.empty')?.textContent)
        .toBe('Nothing here yetOnce a night or a day has arrived, it shows up here.')
      // Not the not_synced words, which mean the person turned a data type off.
      expect(container!.textContent).not.toContain('Not being synced')
    } finally { restore() }
  })

  // One figure with a value is enough for the cards: the empty state is for a page with nothing.
  // No night and no recovery reading at all, so the amendment applies and the top row is omitted
  // rather than led by an empty Recovery card - the bottom row still draws, on the one figure
  // (activeMinutes) this fixture leaves with a value.
  it('keeps the cards when a single figure has a value', async () => {
    const body = glanceBody()
    const empty = (f: GlanceFigure): GlanceFigure => ({ ...f, value: null })
    const oneFigure: Glance = {
      ...body,
      sleep: null,
      recovery: { ...body.recovery, index: empty(body.recovery.index), restingHeartRate: empty(body.recovery.restingHeartRate), hrv: empty(body.recovery.hrv) },
      day: { ...body.day, steps: empty(body.day.steps), heartRate: { points: [], asOfMs: null, staleSources: [] } },
    }
    const { restore } = await mountPage(oneFigure)
    try {
      expect(titles()).toEqual(['Today', 'This week'])
    } finally { restore() }
  })

  // "On the today tab, you should also see the activities you did." The glance carries today's
  // workouts, already merged across sources by the server, and each row opens the workout's page.
  it('lists today\'s workouts inside the today card, each linking to its page', async () => {
    const body = glanceBody()
    body.day.workouts = [TODAY_RUN, { ...TODAY_RUN, id: 'swim1', startMs: TODAY_RUN.startMs + 4 * 3_600_000, endMs: TODAY_RUN.endMs + 4 * 3_600_000, attrs: { exerciseType: 'SWIMMING_POOL' } }]
    const { restore } = await mountPage(body)
    try {
      // The today card's own list, not a fifth card.
      expect(container!.querySelectorAll('.card')).toHaveLength(4)
      const list = container!.querySelector('.today-workouts')!
      expect(list.closest('.card')).toBe(cardTitled('Today'))
      expect(list.querySelector('.label')?.textContent).toBe('Today\'s activities')
      // Oldest first, the order the day happened in, rather than the Activity list's newest first.
      expect([...list.querySelectorAll('a.session-row-link')].map((a) => a.getAttribute('href')))
        .toEqual(['/activity/run1', '/activity/swim1'])
      expect(list.querySelector('.session-row-type')?.textContent).toBe('Running')
    } finally { restore() }
  })

  // Hidden, not an empty card: a morning before the run is not a morning with nothing to say.
  it('draws no workouts list on a day with none', async () => {
    const { restore } = await mountPage()
    try {
      expect(container!.querySelector('.today-workouts')).toBeNull()
      expect(container!.querySelectorAll('.card')).toHaveLength(4)
    } finally { restore() }
  })

  it('keeps the page when a workout is the only thing today holds', async () => {
    const body = glanceBody()
    const empty = (f: GlanceFigure): GlanceFigure => ({ ...f, value: null, asOfDate: null, asOfMs: null, strip: [] })
    const onlyARun: Glance = {
      ...body,
      sleep: null,
      recovery: {
        ...body.recovery, band: null, missing: ['resting_heart_rate'],
        index: empty(body.recovery.index), restingHeartRate: empty(body.recovery.restingHeartRate), hrv: empty(body.recovery.hrv),
        respiratoryRate: null,
      },
      day: {
        steps: empty(body.day.steps), stepsPace: null, activeMinutes: empty(body.day.activeMinutes),
        heartRate: { points: [], asOfMs: null, staleSources: [] },
        workouts: [TODAY_RUN],
      },
    }
    const { restore } = await mountPage(onlyARun)
    try {
      expect(container!.querySelector('.today-workouts a.session-row-link')?.getAttribute('href')).toBe('/activity/run1')
      expect(container!.textContent).not.toContain('Nothing here yet')
    } finally { restore() }
  })

  it('names the workouts list in Dutch', async () => {
    const body = glanceBody()
    body.day.workouts = [TODAY_RUN]
    const { restore } = await mountPage(body, { lng: 'nl' })
    try {
      expect(container!.querySelector('.today-workouts .label')?.textContent).toBe('Activiteiten van vandaag')
    } finally { restore() }
  })

  // Once: the words under the dials, not a "No reading yet" as well.
  it('says why recovery is unscored once, and still draws the resting heart rate and HRV', async () => {
    const body = glanceBody()
    body.recovery.index = glanceFigure({ metric: 'recovery_index', value: null, unit: 'score', asOfDate: null })
    const { restore } = await mountPage(body)
    try {
      const recovery = cardTitled('Recovery')!
      expect(recovery.textContent!.split('Not enough readings to score yet.')).toHaveLength(2)
      expect(recovery.querySelector('.dash-recovery-words')?.textContent).toBe('Not enough readings to score yet.')
      expect(recovery.querySelector('.glance-note')).toBeNull()
      expect(recovery.textContent).not.toContain('No reading yet')
      expect([...recovery.querySelectorAll('.dash-dial > .label')].map((l) => l.textContent)).toEqual(['Resting heart rate', 'Score', 'HRV'])
      expect(recovery.querySelectorAll('.usual-gauge')).toHaveLength(2)
    } finally { restore() }
  })

  // The subtitle names the day, so a figure on that same day does not name it again.
  it('names recovery\'s day once, in the subtitle', async () => {
    const { restore } = await mountPage()
    try {
      const recovery = cardTitled('Recovery')!
      expect(recovery.querySelector('.dash-card-title span')?.textContent).toBe('today')
      expect(recovery.querySelector('.glance-asof')).toBeNull()
    } finally { restore() }
  })

  it('keeps a recovery gauge\'s own day when it is not the index\'s', async () => {
    const body = glanceBody()
    body.recovery.hrv = { ...body.recovery.hrv, asOfDate: '2026-09-22' }
    const { restore } = await mountPage(body)
    try {
      const hrv = [...cardTitled('Recovery')!.querySelectorAll('.dash-dial')].find((d) => d.querySelector('.label')?.textContent === 'HRV')
      expect(hrv?.querySelector('.glance-asof')?.textContent).toBe('yesterday')
    } finally { restore() }
  })

  // A classic night (ASLEEP and RESTLESS only) draws an empty chart, which must still say why. The
  // night card keeps the hypnogram's totals row, so the reason sits where the totals would.
  it('still says an unstaged night was not staged', async () => {
    const body = glanceBody()
    body.sleep = { ...body.sleep!, segments: body.sleep!.segments.map((s) => ({ ...s, stage: 'ASLEEP' })) }
    const { restore } = await mountPage(body)
    try {
      expect(cards()[0]!.querySelector('.hypnogram-totals')?.textContent).toBe('This night was not staged, so there is nothing to total.')
    } finally { restore() }
  })

  // A quiet source is announced once, in the status panel (StatusPanel.tsx), as on every range page
  // (stale-source-warnings.test.tsx). The payload still carries staleSources for the server's other
  // clients; no dashboard card reads them, whether the quiet source is behind a figure, behind the
  // heart rate trace, or behind the night and recovery figures the Week card also draws on.
  it('puts no stale-source mark on any card, whatever the payload says went quiet', async () => {
    const quiet = [{ sourceId: 's1', name: 'My watch', lastReportedDate: '2026-09-10', medianGapDays: 1 }]
    const body = glanceBody()
    body.day.steps = { ...body.day.steps, staleSources: quiet }
    body.day.activeMinutes = { ...body.day.activeMinutes, staleSources: quiet }
    body.day.heartRate = { ...body.day.heartRate, staleSources: quiet }
    body.sleep = { ...body.sleep!, asleep: { ...body.sleep!.asleep, staleSources: quiet } }
    body.recovery = { ...body.recovery, restingHeartRate: { ...body.recovery.restingHeartRate, staleSources: quiet } }
    const { restore } = await mountPage(body)
    try {
      expect(titles()).toEqual(['Last night', 'Recovery', 'Today', 'This week'])
      // A card's head row is its title and its link, and nothing between them.
      expect(cards().map((card) => [...card.querySelector('.dash-card-head')!.children].map((child) => child.tagName)))
        .toEqual([['H2', 'A'], ['H2', 'A'], ['H2', 'A'], ['H2']])
      expect(container!.querySelectorAll('.source-warning')).toHaveLength(0)
      expect(container!.textContent).not.toMatch(/has not reported/)
    } finally { restore() }
  })

  // The date is the glance's own today, read in the person's language; the span after it is the
  // heart rate's last reading in the person's zone.
  it('states the date and its span from the heart rate\'s last reading, in the person\'s zone', async () => {
    const { restore } = await mountPage()
    try {
      // 09:38 UTC is 11:38 in Amsterdam; the steps' own 09:32 must not be the one it reads.
      expect(dateLine()).toBe('Wednesday, September 23 · last night, and today until 11:38')
      // The line ends in an ellipsis where it runs out, so the whole of it is in the tooltip.
      expect(container!.querySelector('.dash-date')?.getAttribute('title')).toBe(dateLine())
    } finally { restore() }
  })

  it('falls back to the steps\' last reading, and to no time at all', async () => {
    const body = glanceBody()
    body.day.heartRate = { ...body.day.heartRate, asOfMs: null }
    const stepsOnly = await mountPage(body)
    try {
      expect(dateLine()).toBe('Wednesday, September 23 · last night, and today until 11:32')
    } finally { stepsOnly.restore() }
    act(() => { root!.unmount() })
    root = createRoot(container!)

    const none = glanceBody()
    none.day.heartRate = { ...none.day.heartRate, asOfMs: null }
    none.day.steps = { ...none.day.steps, asOfMs: null }
    const neither = await mountPage(none)
    try {
      expect(dateLine()).toBe('Wednesday, September 23 · last night, and today so far')
    } finally { neither.restore() }
  })

  // "Last night" would be a claim about a night the page does not have.
  it('says no night was recorded in the span line when there is none', async () => {
    const withTime = await mountPage({ ...glanceBody(), sleep: null })
    try {
      expect(dateLine()).toBe('Wednesday, September 23 · no night recorded · today until 11:38')
    } finally { withTime.restore() }
    act(() => { root!.unmount() })
    root = createRoot(container!)

    const none = glanceBody()
    none.sleep = null
    none.day.heartRate = { ...none.day.heartRate, asOfMs: null }
    none.day.steps = { ...none.day.steps, asOfMs: null }
    const noTime = await mountPage(none)
    try {
      expect(dateLine()).toBe('Wednesday, September 23 · no night recorded · today so far')
    } finally { noTime.restore() }
  })

  // The locale parity guard compares key sets and never renders, so the Dutch page is rendered
  // once here to see that it reads as Dutch.
  it('renders in Dutch', async () => {
    const { restore } = await mountPage(glanceBody(), { lng: 'nl' })
    try {
      expect(container!.querySelector('h1')?.textContent).toBe('Goedemorgen')
      expect(titles()).toEqual(['Afgelopen nacht', 'Herstel', 'Vandaag', 'Deze week'])
      expect(dateLine()).toBe('woensdag 23 september · afgelopen nacht, en vandaag tot 11:38')
      expect(container!.textContent).toContain('Stappen')
      expect(container!.textContent).not.toMatch(/\bglance\.[a-zA-Z]/)
      // One usual sentence and one as-of line, read whole: the parity guard never renders, and
      // these once ended on a bare adjective ("boven je gebruikelijke 52 – 60") with every test green.
      const rhr = cardTitled('Herstel')!.querySelector('.usual-gauge')
      expect(rhr?.getAttribute('aria-label')).toBe('Rusthartslag 62 bpm, boven je gebruikelijke bereik 52 – 60')
      // The heart rate trace's as-of line, read for a screen reader only since the trace became the
      // compact form (spec amendment 2026-09-24): reached through the chart's own aria-describedby,
      // so it is the description the chart announces rather than any line that happens to match.
      const trace = cardTitled('Vandaag')!.querySelector('[role="img"][aria-label="Hartslag vandaag"]')
      const described = container!.querySelector(`[id="${trace?.getAttribute('aria-describedby')}"]`)
      expect(described?.textContent).toBe('bijgewerkt om 11:38')
      expect(described?.className).toBe('sr-only')
    } finally { restore() }
  })

  // The same reason, for a past day: its header, the day's verdict and the calendar's legend, read whole.
  it('renders a past day and its calendar in Dutch', async () => {
    window.history.replaceState(null, '', '/?day=2026-09-22')
    const body = glanceBody()
    // A finished day's steps as the server sends them: whole, and judged against the usual day.
    const steps = { ...body.day.steps, value: 10200, partial: false, standing: 'above' as const }
    const past: Glance = {
      ...body, today: '2026-09-22', finished: true, nav: { previous: '2026-09-21', next: '2026-09-23' },
      day: { ...body.day, steps },
    }
    const { client, restore } = await mountPage(past, { lng: 'nl' })
    try {
      expect(container!.querySelector('h1')?.textContent).toBe('dinsdag 22 september')
      expect(dateLine()).toBe('die nacht, en de hele dag')
      const night = cardTitled('Die nacht')!
      expect(night.querySelector('.dash-card-title')?.textContent).toBe('Die nacht di 22 – wo 23 sep')
      const day = cardTitled('Die dag')!
      expect(day.querySelector('.dash-card-title')?.textContent).toBe('Die dag dinsdag 22 september')
      expect(day.querySelector('.dash-pace')?.textContent).toBe('boven je gebruikelijke bereik 8.000 – 9.500')
      expect(day.querySelector('.dash-caption')?.textContent).toBe('de 7 dagen tot en met die dag')
      expect(night.querySelector('.dash-caption')?.textContent).toBe('die nacht en de zes ervoor')
      expect(cardTitled('Die week')!.querySelector('.dash-card-title')?.textContent).toBe('Die week de 7 dagen tot en met die dag')
      act(() => { container!.querySelector<HTMLButtonElement>('button[aria-haspopup]')!.click() })
      await flush(client, () => document.body.innerHTML)
      expect([...document.querySelectorAll('.cal-legend-line')].map((l) => l.textContent))
        .toEqual(['Slaap gebruikelijk afwijkend', 'Stappen gehaald niet gehaald'])
      expect(document.querySelector('.cal-note')?.textContent).toBe('Grijs: geen gegevens')
      expect(document.querySelector('.cal-today')?.textContent).toBe('Vandaag')
    } finally { restore() }
  })

  // The clock and the zone are known before the glance arrives, so the greeting does not wait for it.
  it('shows the loading state under the greeting while the glance is on its way', async () => {
    const original = globalThis.fetch
    // A /glance that never answers, so the page stays in its loading branch.
    globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
      client.setQueryData(queryKeys.session(), PERSON)
      act(() => {
        root!.render(<I18nProvider lng="en"><QueryClientProvider client={client}><Dashboard /></QueryClientProvider></I18nProvider>)
      })
      expect(container!.querySelector('h1')?.textContent).toBe('Good morning')
      expect(container!.querySelector('.empty')?.textContent).toBe('Loading')
      expect(container!.querySelectorAll('.dashboard > .grid > .card[data-span="12"] .empty')).toHaveLength(1)
    } finally { globalThis.fetch = original }
  })

  it('shows the error state, under the greeting, with a retry that asks again', async () => {
    const { seen, client, restore } = await mountPage(glanceBody(), { status: 500 })
    try {
      expect(container!.querySelectorAll('.card')).toHaveLength(1)
      expect(container!.querySelector('.dashboard > .grid > .card[data-span="12"] button')?.textContent).toBe('Try again')
      expect(container!.querySelector('h1')?.textContent).toBe('Good morning')
      const retry = container!.querySelector('button')
      expect(retry?.textContent).toBe('Try again')
      act(() => { retry!.click() })
      await flush(client, () => container!.innerHTML)
      expect(seen.filter((u) => u.includes('/glance'))).toHaveLength(2)
    } finally { restore() }
  })

  describe('what is worth noting', () => {
    const warm: WorthNoting = { kind: 'vital', metric: 'sleep_temperature', value: 34.6, standing: 'above' }
    const steps: WorthNoting = { kind: 'record', of: 'day', metric: 'steps', value: 21_304, more: 0 }
    const unknown = { kind: 'mood', value: 3 } as unknown as WorthNoting
    it('keeps the words of an item whose page the demo has not recorded, without a link or an arrow', async () => {
      limitLinks((to) => !to.startsWith('/health'))
      onTestFinished(() => { limitLinks(() => true) })
      const { restore } = await mountPage({ ...glanceBody(), worthNoting: [warm, steps] })
      try {
        const [plain, linked] = [...container!.querySelectorAll('.worth-noting > li')]
        expect(plain!.textContent!.replaceAll('\u00a0', ' ')).toBe('Skin temperature 34.6 °C well above your usual')
        expect(plain!.querySelector('a, svg')).toBeNull()
        // The class that gives a row its height and place.
        expect(plain!.querySelector('.worth-noting-link')).not.toBeNull()
        expect(linked!.querySelector('a.worth-noting-link svg')).not.toBeNull()
      } finally {
        restore()
      }
    })

    const spoken = () => [...container!.querySelectorAll('.worth-noting a')].map((a) => a.textContent!.replaceAll('\u00a0', ' '))

    it.each<[string, WorthNoting[] | undefined]>([
      ['no field, from an older server', undefined], ['nothing in it', []], ['only an item this page does not know', [unknown]],
    ])('draws no strip with %s', async (_, worthNoting) => {
      const { restore } = await mountPage({ ...glanceBody(), worthNoting })
      try {
        expect(cards().map((card) => card.getAttribute('data-span'))).toEqual(['8', '4', '8', '4'])
        expect(container!.textContent).not.toContain('Worth noting')
      } finally { restore() }
    })

    it('leads the cards with one full-width card of links', async () => {
      const { restore } = await mountPage({ ...glanceBody(), worthNoting: [warm, steps] })
      try {
        expect(cards().map((card) => card.getAttribute('data-span'))).toEqual(['12', '8', '4', '8', '4'])
        expect(cards()[0]!.querySelector('h2')?.textContent).toBe('Worth noting')
        expect(spoken()).toEqual(['Skin temperature 34.6 °C well above your usual', 'New record 21,304 steps best day'])
        expect([...container!.querySelectorAll('.worth-noting a')].map((a) => a.getAttribute('href')))
          .toEqual([`/health?range=week&on=${TODAY}`, '/records'])
      } finally { restore() }
    })

    it('dims with the cards while another day loads, and goes when that day is an ordinary one', async () => {
      const { client, restore } = await mountPage({ ...glanceBody(), worthNoting: [warm] })
      let answer = (): void => {}
      const loaded = globalThis.fetch
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (!String(input).includes('/glance?day=')) return loaded(input)
        await new Promise<void>((resolve) => { answer = resolve })
        return new Response(JSON.stringify({ ...glanceBody(), today: '2026-09-22', finished: true, worthNoting: [] }), { headers: { 'content-type': 'application/json' } })
      }) as typeof fetch
      try {
        await act(async () => { navigate('/?day=2026-09-22') })
        expect(container!.querySelector('.dashboard-grid-stale .worth-noting')).not.toBeNull()
        await act(async () => { answer() })
        await flush(client, () => container!.innerHTML)
        expect(container!.querySelector('.dashboard-grid-stale')).toBeNull()
        expect(container!.querySelector('.worth-noting')).toBeNull()
      } finally { restore() }
    })

    it('draws no strip over a day with nothing to show', async () => {
      const { restore } = await mountPage({ ...nothingBody(), worthNoting: [steps] })
      try {
        expect(container!.querySelectorAll('.card')).toHaveLength(1)
        expect(container!.querySelector('.worth-noting')).toBeNull()
      } finally { restore() }
    })
  })

  // Carried over from the old dashboard-cards.test.tsx with the same intent: the page and its night
  // card draw from the payload, never from the July fixtures module that NightCard's Stage comment cites.
  it('does not import the fixtures', () => {
    expect(readFileSync('apps/web/src/pages/Dashboard.tsx', 'utf8')).not.toContain('fixtures/july')
    expect(readFileSync('apps/web/src/pages/dashboard/NightCard.tsx', 'utf8')).not.toContain('fixtures/july')
  })

  // One read: the old Dashboard issued a dozen (series per agg, insights, nights, annotations).
  // /sources is the heart rate trace's own legend lookup (IntradayHeartRate's useSourceNames), a
  // name table rather than a read of anyone's data, so it is the one other request allowed. The
  // recovery card's HRV stretch note is the second: one day of /hrv-deviation, for the HRV reading's
  // own day, because /glance's body is pinned by the phone app's fixtures and cannot carry it. The
  // today card's distance, energy and zone minutes are the third, the read the phone app shares.
  it('makes one data request, to /glance, and one each for the HRV stretch and the day\'s activity', async () => {
    const { seen, restore } = await mountPage()
    try {
      const data = seen.filter((u) => !u.includes('/sources') && !u.includes('/api/auth/me'))
      expect(data).toEqual(['/api/v1/p/p1/glance', '/api/v1/p/p1/hrv-deviation?from=2026-09-23&to=2026-09-23', '/api/v1/p/p1/activity/day/2026-09-23'])
    } finally { restore() }
  })
})
