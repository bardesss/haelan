import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ComponentProps } from 'react'
import { DashCard } from '../src/pages/dashboard/cardShared.js'
import { NightCard } from '../src/pages/dashboard/NightCard.js'
import { RecoveryCard } from '../src/pages/dashboard/RecoveryCard.js'
import { TodayCard } from '../src/pages/dashboard/TodayCard.js'
import { WeekCard } from '../src/pages/dashboard/WeekCard.js'
import { formatFigure } from '../src/pages/dashboard/glanceText.js'
import { I18nextProvider } from 'react-i18next'
import { I18nProvider, initI18n } from '../src/i18n/index.js'
import type { Session } from '../src/auth/session.js'
import type { HrvRun } from '../src/data/useHrvDeviation.js'
import { hrvDeviationPath, hrvRunKeyFrom } from '../src/data/useHrvDeviation.js'
import { queryKeys } from '../src/api/queryKeys.js'
import { addDays } from '../src/controls/range.js'
import type { GlanceFigure, GlanceSleep, GlanceRecovery, GlanceDay } from '../src/data/useGlance.js'
import { glanceBody, GLANCE_TODAY } from './glanceFixture.js'
import { activityDayBody } from './activityDayFixture.js'
import { TodayFigures } from '../src/pages/dashboard/TodayFigures.js'
import type { Sparkline } from '../src/charts/Sparkline.js'
import type { IntradayHeartRate } from '../src/charts/IntradayHeartRate.js'

// Sparkline itself never renders to static markup (its chart lives behind a useEffect, which
// renderToStaticMarkup never runs) - the echarts option a card hands it, band labels included, is
// invisible to every other test in this file the same way it always has been. Mocked to a spy
// component rather than driving a real chart mount (sparkline-lifecycle.test.tsx's own device):
// this file's other cases render to static markup with no DOM at all, and this is the one test that
// needs to see a prop rather than a rendered string.
let sparklineProps: ComponentProps<typeof Sparkline> | null = null
// The id the strip is described by (BasisContext, which ChartFigure points aria-describedby at),
// read off the context the spy renders in.
let sparklineDescribedBy: string | undefined
vi.mock('../src/charts/Sparkline.js', async () => {
  const { useContext } = await import('react')
  const { BasisContext } = await import('../src/components/basis.js')
  return {
    Sparkline: (props: ComponentProps<typeof Sparkline>) => {
      sparklineProps = props
      sparklineDescribedBy = useContext(BasisContext)
      return null
    },
  }
})

// The heart rate trace's props, read the way sparklineProps are for the strips: its x axis bounds live
// in the echarts option, which static markup never builds. A pass-through rather than a stub, so the
// chart's own markup (its host and table) still reaches every case that counts them.
let heartRateProps: ComponentProps<typeof IntradayHeartRate> | null = null
vi.mock('../src/charts/IntradayHeartRate.js', async (importOriginal) => {
  const actual = (await importOriginal()) as { IntradayHeartRate: typeof IntradayHeartRate }
  return {
    ...actual,
    IntradayHeartRate: (props: ComponentProps<typeof IntradayHeartRate>) => {
      heartRateProps = props
      return actual.IntradayHeartRate(props)
    },
  }
})

// The markup's chart hosts and their accessible tables, counted the way pages.test.tsx's chart
// rule counts them: one sr-only table per role="img" host.
function chartHosts(html: string): number {
  return [...html.matchAll(/<div[^>]*role="img"[^>]*>/g)].length
}
function srTables(html: string): number {
  return [...html.matchAll(/<table class="sr-only">/g)].length
}

function render(props: Partial<Parameters<typeof DashCard>[0]> = {}): string {
  return renderToStaticMarkup(
    <I18nProvider lng="en">
      <DashCard span={4} title="Today" subtitle="so far" {...props}>
        <div>content</div>
      </DashCard>
    </I18nProvider>,
  )
}

describe('DashCard', () => {
  it('renders the link only when given', () => {
    expect(render()).not.toContain('card-link')
    expect(render({ link: { to: '/activity', text: 'View activity' } }))
      .toContain('<a href="/activity" class="card-link">View activity</a>')
  })
})

const TODAY = GLANCE_TODAY

// glanceBody().sleep is typed GlanceSleep | null on the payload; every case here supplies a night,
// so the assertion is made once here rather than at every call site below.
function sleepFixture(over: {
  asleep?: Partial<GlanceFigure>, efficiency?: Partial<GlanceFigure>,
  bedtime?: Partial<GlanceFigure>, waketime?: Partial<GlanceFigure>,
} = {}): GlanceSleep {
  const sleep = glanceBody().sleep as GlanceSleep
  return {
    ...sleep,
    asleep: { ...sleep.asleep, ...over.asleep },
    efficiency: { ...sleep.efficiency, ...over.efficiency },
    bedtime: { ...sleep.bedtime, ...over.bedtime },
    waketime: { ...sleep.waketime, ...over.waketime },
  }
}

function renderNight(props: Partial<Parameters<typeof NightCard>[0]> = {}, lng = 'en'): string {
  return renderToStaticMarkup(
    <I18nProvider lng={lng}>
      <NightCard sleep={sleepFixture()} span={8} today={TODAY} {...props} />
    </I18nProvider>,
  )
}

describe('NightCard', () => {
  beforeEach(() => {
    sparklineProps = null
  })

  it('leads with the time asleep in display type, and links to the night', () => {
    const html = renderNight()
    expect(html).toContain('class="dash-headline"')
    expect(html).toContain('href="/sleep/night/2026-09-23"')
  })

  // One rule on every page (PATTERNS.md): the verdict words take the tone, the value stays plain.
  it('says a secondary figure outside its usual in words as well as colour, the value itself plain', () => {
    const sleep = sleepFixture({ bedtime: { metric: 'sleep_bedtime_minutes', value: 14, standing: 'above', judged: null } })
    const html = renderNight({ sleep })
    expect(html).toContain('<b class="dash-mini-value">00:14</b>')
    // The night page's words for a clock time, its range dropped (F12).
    expect(html).toContain('<span class="dash-mini-note is-out"> later than your usual</span>')
  })

  // F6: a mini's note takes the tone its verdict takes (verdictTone), so an efficiency the server
  // judged better is green, not the warning colour every "above" used to get.
  it('colours a secondary figure\'s note by the server\'s judgement, better green and worse red', () => {
    const better = renderNight({ sleep: sleepFixture({ efficiency: { value: 97, standing: 'above', judged: 'better' } }) })
    expect(better).toContain('<b class="dash-mini-value">97\u00a0%</b>')
    expect(better).toContain('<span class="dash-mini-note better"> above your usual</span>')
    const worse = renderNight({ sleep: sleepFixture({ efficiency: { value: 80, standing: 'below', judged: 'worse' } }) })
    expect(worse).not.toContain('dash-mini-value worse')
    expect(worse).toContain('<span class="dash-mini-note worse"> below your usual</span>')
  })

  // F9: the night's own verdict is printed when it is outside its usual, in its tone, and the strip
  // is then described by that printed line rather than by a hidden copy.
  it('prints the night\'s verdict when it is outside its usual, and describes the strip by it', () => {
    const html = renderNight({ sleep: sleepFixture({ asleep: { value: 300, standing: 'below', judged: 'worse' } }) })
    const id = /<p id="([^"]+)" class="detail-verdict worse">below your usual 6h 05m – 7h 20m<\/p>/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(sparklineDescribedBy).toBe(id)
    expect(html).not.toMatch(/<p class="sr-only" id="[^"]+">below your usual/)
  })

  it('prints no verdict for a night within its usual', () => {
    expect(renderNight()).not.toContain('detail-verdict')
  })

  // A night slept in Honolulu (UTC-10), 22:00 to 06:00 local: its own dates are the 22nd and the
  // 23rd. Read in Amsterdam, where the card used to read it, both ends fall on the 23rd.
  it('dates the night by the offsets it was recorded under, not by the reader\'s zone', () => {
    const sleep = {
      ...sleepFixture(), startMs: Date.UTC(2026, 8, 23, 8, 0), endMs: Date.UTC(2026, 8, 23, 16, 0),
      startOffsetMinutes: -600, endOffsetMinutes: -600,
    }
    expect(renderNight({ sleep })).toMatch(/<h2 class="dash-card-title"><strong>Last night<\/strong> <span>Tue, Sep 22[^<]*Wed, Sep 23<\/span><\/h2>/)
    // And the wake end by its own offset: slept in Auckland (UTC+12), 22:00 to 06:00 local, which
    // read at +120 would end on the 22nd, the same day it began.
    const auckland = {
      ...sleepFixture(), startMs: Date.UTC(2026, 8, 22, 10, 0), endMs: Date.UTC(2026, 8, 22, 18, 0),
      startOffsetMinutes: 720, endOffsetMinutes: 720,
    }
    expect(renderNight({ sleep: auckland })).toMatch(/<span>Tue, Sep 22[^<]*Wed, Sep 23<\/span><\/h2>/)
  })

  // A past day's page is "that night, and the whole day": its night is that night, not last night.
  it('is titled That night on a finished day, and Last night on today', () => {
    expect(renderNight({ finished: true })).toMatch(/<h2 class="dash-card-title"><strong>That night<\/strong> <span>[^<]+<\/span><\/h2>/)
    expect(renderNight()).toMatch(/<h2 class="dash-card-title"><strong>Last night<\/strong> <span>[^<]+<\/span><\/h2>/)
  })

  // A finished night has no reading still to come, and its strip ends on that night, not last night.
  it('words a missing figure and the strip as over on a finished day', () => {
    const html = renderNight({ finished: true, sleep: sleepFixture({ efficiency: { value: null } }) })
    expect(html).toContain('<b class="dash-mini-value">No reading</b>')
    expect(html).toContain('<p class="dash-caption">that night and the six before it</p>')
    expect(sparklineProps?.label).toBe('Time asleep, that night and the six before it')
    expect(html).not.toMatch(/last night|No reading yet/)
  })

  // One wording for one strip: the night page captions it "this night and the six before it".
  it('captions today\'s strip in the night page\'s words', () => {
    expect(renderNight()).toContain('<p class="dash-caption">last night and the six before it</p>')
  })

  // The hypnogram's description names the night by the day it ended, in words, on any day: "most
  // recent night, 2026-09-23" was wrong on a past day and read an ISO date aloud.
  it('describes the hypnogram by the night\'s own date in words, never an ISO date', () => {
    const html = renderNight({ finished: true })
    expect(html).toMatch(/<p class="sr-only" id="[^"]+">the night that ended Wednesday, September 23<\/p>/)
    expect(html).toContain('aria-label="Sleep stages through the night that ended Wednesday, September 23"')
    expect(html).not.toContain('most recent night')
  })

  it('keeps the usual sentence for a screen reader on the strip', () => {
    const html = renderNight()
    expect(html).toContain('within your usual')
  })

  // R3: "the usual range is drawn as a shaded band behind each seven-day strip, with its two edges
  // labelled" - the shading alone (baseline={band}) is the first half of that sentence; this pins
  // the second. Asserted on the prop the strip's own Sparkline is actually given, not on rendered
  // text: bandLabels never reaches static markup (Sparkline's chart lives behind a useEffect that
  // renderToStaticMarkup does not run), so a substring check here would pass whether or not the
  // wiring existed.
  it('gives the strip its band edges as text, matching the usual line\'s own low and high', () => {
    const sleep = sleepFixture()
    renderNight({ sleep })
    const baseline = sleep.asleep.baseline!
    expect(sparklineProps?.bandLabels).toEqual({
      low: formatFigure({ ...sleep.asleep, value: baseline.low }, 'en'),
      high: formatFigure({ ...sleep.asleep, value: baseline.high }, 'en'),
    })
  })

  it('gives the strip no band labels when the baseline is too thin to show at all', () => {
    const sleep = sleepFixture({ asleep: { baseline: { center: 400, low: 360, high: 440, thin: true } } })
    renderNight({ sleep })
    expect(sparklineProps?.bandLabels).toBeUndefined()
  })

  // Spec amendment 2026-09-24 (T2): the hypnogram's compact form ends in one faint line of stage
  // totals, and the awake explanation the Sleep page prints under it does not come along. A night
  // with an awake segment, since that is the only night the full form prints the note on.
  it('ends the hypnogram in one faint line of stage totals, without the awake paragraph', () => {
    const base = sleepFixture()
    const start = base.startMs
    const sleep: GlanceSleep = {
      ...base,
      segments: [
        { stage: 'LIGHT', startMs: start, endMs: start + 60 * 60_000 },
        { stage: 'AWAKE', startMs: start + 60 * 60_000, endMs: start + 67 * 60_000 },
        { stage: 'DEEP', startMs: start + 67 * 60_000, endMs: start + 167 * 60_000 },
        { stage: 'REM', startMs: start + 167 * 60_000, endMs: start + 214 * 60_000 },
      ],
    }
    const html = renderNight({ sleep })
    expect(html).toContain('<p class="hypnogram-totals is-compact">Deep 1h\u00a040m · Light 1h\u00a000m · REM 0h\u00a047m · Awake 0h\u00a007m</p>')
    expect(html).not.toContain('class="hypnogram-totals"')
    expect(html).not.toContain('Awake counts the awake stages')
  })

  it('writes the stage totals\' hours as "u" in Dutch', () => {
    const base = sleepFixture()
    const start = base.startMs
    const sleep: GlanceSleep = {
      ...base,
      segments: [
        { stage: 'LIGHT', startMs: start, endMs: start + 60 * 60_000 },
        { stage: 'DEEP', startMs: start + 60 * 60_000, endMs: start + 160 * 60_000 },
      ],
    }
    const totals = /<p class="hypnogram-totals is-compact">([^<]*)<\/p>/.exec(renderNight({ sleep }, 'nl'))
    expect(totals?.[1]).toBe('Diep 1u\u00a040m · Licht 1u\u00a000m')
  })

  it('draws no visible show-numbers control, and keeps each chart\'s table for assistive tech', () => {
    const html = renderNight()
    expect(html).not.toContain('chart-table-toggle')
    expect(chartHosts(html)).toBe(1)
    expect(srTables(html)).toBe(1)
    expect(sparklineProps?.tableToggle).toBe(false)
  })

  // Task 19b: the compact hypnogram grows to 112px when the night card has the row to itself (span
  // 12), and stays at the compact default 96px otherwise (span 8, or phone).
  it('draws its compact hypnogram taller when it has the row to itself', () => {
    // Sparkline is the mocked spy in this file (returns null), so the strip never reaches static
    // markup and the hypnogram is the only chart host either render produces.
    expect(renderNight({ span: 8 })).toMatch(/role="img"[^>]*style="[^"]*height:96px/)
    expect(renderNight({ span: 12 })).toMatch(/role="img"[^>]*style="[^"]*height:112px/)
  })

  it('hands the strip a dot per night and the server\'s verdict for each', () => {
    const base = sleepFixture()
    const sleep = sleepFixture({
      asleep: { strip: base.asleep.strip.map((d, i) => ({ ...d, standing: i === 2 ? 'above' as const : null })) },
    })
    renderNight({ sleep })
    expect(sparklineProps?.dots).toBe(true)
    expect(sparklineProps?.pointStandings).toEqual([null, null, 'above', null, null, null, null])
  })

  // F8: each dot's tone is its night's verdict, so the strip hands the server's judgement too.
  it('hands the strip each night\'s judgement, for its dot\'s tone', () => {
    const base = sleepFixture()
    const sleep = sleepFixture({
      asleep: { strip: base.asleep.strip.map((d, i) => ({ ...d, standing: i === 2 ? 'above' as const : null, judged: i === 2 ? 'better' as const : null })) },
    })
    renderNight({ sleep })
    expect(sparklineProps?.pointJudged).toEqual([null, null, 'better', null, null, null, null])
  })

  // Each night is judged against its own day's usual, so the strip's band steps night by night.
  it('hands the strip each night\'s own band, the thin and missing ones as gaps', () => {
    const base = sleepFixture()
    const sleep = sleepFixture({
      asleep: { strip: base.asleep.strip.map((d, i) => ({ ...d, band: i === 0 ? null : { center: 400 + i, low: 360 + i, high: 440 + i, thin: i === 1 } })) },
    })
    renderNight({ sleep })
    expect(sparklineProps?.bands).toEqual([null, null, ...[2, 3, 4, 5, 6].map((i) => ({ low: 360 + i, high: 440 + i }))])
  })
})

function recoveryFixture(over: {
  index?: Partial<GlanceFigure>, restingHeartRate?: Partial<GlanceFigure>, hrv?: Partial<GlanceFigure>,
  band?: GlanceRecovery['band'], respiratoryRate?: Partial<GlanceFigure> | null,
} = {}): GlanceRecovery {
  const recovery = glanceBody().recovery
  return {
    ...recovery,
    index: { ...recovery.index, ...over.index },
    restingHeartRate: { ...recovery.restingHeartRate, ...over.restingHeartRate },
    hrv: { ...recovery.hrv, ...over.hrv },
    band: 'band' in over ? over.band! : recovery.band,
    respiratoryRate: 'respiratoryRate' in over
      ? (over.respiratoryRate === null ? null : { ...recovery.restingHeartRate, ...over.respiratoryRate })
      : recovery.respiratoryRate,
  }
}

const HRV_PERSON = { personId: 'p1' } as Session

function hrvRunFixture(over: Partial<HrvRun> = {}): HrvRun {
  return { side: 'below', days: 5, capped: false, since: '2026-09-18', sideNights: 5, weekReadings: 7, filledDays: 0, ...over }
}

/** The recovery card with a session cached, and the HRV stretch for its HRV day when `run` is given. */
function renderRecovery(props: Partial<Parameters<typeof RecoveryCard>[0]> = {}, run?: HrvRun | null, lng: 'en' | 'nl' = 'en'): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(queryKeys.session(), HRV_PERSON)
  const recovery = props.recovery ?? recoveryFixture()
  if (run !== undefined && recovery.hrv.asOfDate !== null) {
    client.setQueryData(queryKeys.resource('p1', 'hrv-deviation', {
      from: hrvRunKeyFrom(recovery.hrv.asOfDate), to: recovery.hrv.asOfDate,
    }), { days: [], run })
  }
  hrvRequests = []
  lastClient = client
  const original = globalThis.fetch
  globalThis.fetch = ((url: string) => { hrvRequests.push(String(url)); return Promise.resolve(new Response('{}')) }) as typeof fetch
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <I18nProvider lng={lng}>
          <RecoveryCard recovery={recoveryFixture()} span={4} wide={false} today={TODAY} timezone="UTC" {...props} />
        </I18nProvider>
      </QueryClientProvider>,
    )
  } finally {
    globalThis.fetch = original
  }
}
let hrvRequests: string[] = []
let lastClient: QueryClient | null = null
/** The HRV stretch queries the last render put in the cache, seeded ones included. */
const hrvQueriesFor = (day: string) => lastClient!.getQueryCache().getAll().filter((q) => q.queryKey[2] === 'hrv-deviation' && JSON.stringify(q.queryKey).includes(day))

describe('RecoveryCard', () => {
  beforeEach(() => {
    sparklineProps = null
  })

  it('draws the score between the two gauges, each named by its usual sentence', () => {
    const html = renderRecovery()
    expect(html.indexOf('usual-gauge')).toBeLessThan(html.indexOf('score-ring'))
    expect(html.lastIndexOf('usual-gauge')).toBeGreaterThan(html.indexOf('score-ring'))
    expect(html).toMatch(/aria-label="Resting heart rate 62 bpm, above your usual/)
  })

  it('unscored: an empty ring, the reason once, and the gauges labelled yesterday', () => {
    const recovery = recoveryFixture({
      index: { value: null, asOfDate: null },
      restingHeartRate: { asOfDate: '2026-09-22' },
      hrv: { asOfDate: '2026-09-22' },
    })
    const html = renderRecovery({ recovery })
    expect(html).toContain('>Not scored<')
    expect(html.match(/Not enough readings to score yet\./g)).toHaveLength(1)
    expect(html.match(/>yesterday</g)).toHaveLength(2)
    // The ring's own accessible name, not just "Score": a screen reader on an unscored day has
    // nothing else on the ring itself saying there is no score, unlike a sighted reader who sees
    // the empty ring and "Not scored" beside it.
    expect(html).toContain('aria-label="Score, not scored"')
  })

  it('wide: the card carries is-wide, which is what shows the seven-day strip', () => {
    const html = renderRecovery({ span: 12, wide: true })
    expect(html).toContain('dash-recovery is-wide')
    expect(html).toContain('class="dash-recovery-strip"')
  })

  it('narrow: the strip is in the markup for the mid band, hidden by CSS otherwise', () => {
    const html = renderRecovery()
    expect(html).not.toContain('is-wide')
    expect(html).toContain('class="dash-recovery-strip"')
  })

  // A thin baseline is not the person's usual yet, so no gauge shades one. The default fixture's
  // two gauges both draw a band, which is what makes the absence here mean something.
  it('draws no usual band on a gauge whose baseline is thin', () => {
    expect(renderRecovery().match(/class="usual-gauge-band"/g)).toHaveLength(2)
    const recovery = recoveryFixture({
      restingHeartRate: { baseline: { center: 56, low: 52, high: 60, thin: true } },
      hrv: { baseline: { center: 50, low: 44, high: 56, thin: true } },
    })
    expect(renderRecovery({ recovery })).not.toContain('usual-gauge-band')
  })

  it('gives the score strip dots, the server\'s verdicts, and no visible show-numbers control', () => {
    const base = recoveryFixture()
    const recovery = recoveryFixture({ index: { strip: base.index.strip.map((d, i) => ({ ...d, standing: i === 0 ? 'below' as const : null })) } })
    renderRecovery({ recovery, span: 12, wide: true })
    expect(sparklineProps?.dots).toBe(true)
    expect(sparklineProps?.pointStandings).toEqual(['below', null, null, null, null, null, null])
    expect(sparklineProps?.tableToggle).toBe(false)
  })
})

describe('RecoveryCard HRV stretch note', () => {
  const hrvDay = () => recoveryFixture().hrv.asOfDate!
  it('names a below stretch, as a line at the bottom of the card, after the breathing one', () => {
    const html = renderRecovery({}, hrvRunFixture({ side: 'below', days: 5 }))
    expect(html).toContain('<p class="glance-note">HRV 5 measured days below your usual</p>')
    expect(html.indexOf('HRV 5 measured')).toBeGreaterThan(html.indexOf('Breathing rate'))
  })
  it('names an above stretch', () => {
    expect(renderRecovery({}, hrvRunFixture({ side: 'above', days: 4 }))).toContain('>HRV 4 measured days above your usual<')
  })
  it('says more than the lookback when the stretch is capped', () => {
    expect(renderRecovery({}, hrvRunFixture({ side: 'below', days: 60, capped: true }))).toContain('>HRV more than 60 days below your usual<')
    expect(renderRecovery({}, hrvRunFixture({ side: 'above', days: 60, capped: true }))).toContain('>HRV more than 60 days above your usual<')
  })
  it('speaks Dutch with whole strings', () => {
    expect(renderRecovery({}, hrvRunFixture({ side: 'below', days: 5 }), 'nl')).toContain('>HRV 5 gemeten dagen onder je gebruikelijke bereik<')
    expect(renderRecovery({}, hrvRunFixture({ side: 'above', days: 5 }), 'nl')).toContain('>HRV 5 gemeten dagen boven je gebruikelijke bereik<')
    expect(renderRecovery({}, hrvRunFixture({ side: 'below', days: 60, capped: true }), 'nl')).toContain('>HRV meer dan 60 dagen onder je gebruikelijke bereik<')
    expect(renderRecovery({}, hrvRunFixture({ side: 'above', days: 60, capped: true }), 'nl')).toContain('>HRV meer dan 60 dagen boven je gebruikelijke bereik<')
  })
  it('renders nothing without a run, so a normal day keeps its height', () => {
    expect(renderRecovery({}, null)).not.toContain('measured days')
    expect(renderRecovery({})).not.toContain('measured days')
  })
  it('asks nothing and shows nothing when HRV has no value', () => {
    const recovery = recoveryFixture({ hrv: { value: null, asOfDate: null } })
    const html = renderRecovery({ recovery }, hrvRunFixture())
    expect(html).not.toContain('measured days')
    expect(hrvRequests).toEqual([])
  })
  // The unvalued gauge draws no note whatever the cache holds, so the markup cannot tell the guard
  // from its absence: what the guard decides is whether the read is made for that day at all, and an
  // observer for it shows in the query cache (a seeded entry is there too, hence the unseeded render).
  it('makes no read for the HRV day when HRV has no value, though its day is known', () => {
    const recovery = recoveryFixture({ hrv: { value: null } })
    const day = recovery.hrv.asOfDate!
    expect(renderRecovery({ recovery })).not.toContain('measured days')
    expect(hrvQueriesFor(day)).toHaveLength(0)
    renderRecovery({ recovery: recoveryFixture() })
    expect(hrvQueriesFor(day)).toHaveLength(1)
  })
  it('prints the lookback when capped, not the measured days', () => {
    expect(renderRecovery({}, hrvRunFixture({ side: 'below', days: 55, capped: true }))).toContain('>HRV more than 60 days below your usual<')
    expect(renderRecovery({}, hrvRunFixture({ side: 'above', days: 55, capped: true }), 'nl')).toContain('>HRV meer dan 60 dagen boven je gebruikelijke bereik<')
  })
  it('keys the read by a window ending on the day and reaching back at least the run depends on', () => {
    const on = hrvDay()
    expect(hrvRunKeyFrom(on) <= addDays(on, -125)).toBe(true)
  })
  it('asks for exactly the HRV day', () => {
    expect(hrvDeviationPath('p1', hrvDay())).toBe(`/api/v1/p/p1/hrv-deviation?from=${hrvDay()}&to=${hrvDay()}`)
  })
})

describe('RecoveryCard on a finished day', () => {
  // The shown day is not today, so "today" and "yesterday" would name the wrong days: the subtitle
  // says the index is that day's, or the day before's.
  it('names the index\'s day as that day, never as today', () => {
    const recovery = recoveryFixture({ index: { asOfDate: '2026-09-22' } })
    const html = renderRecovery({ recovery, today: '2026-09-22', finished: true })
    expect(html).toContain('<h2 class="dash-card-title"><strong>Recovery</strong> <span>that day</span></h2>')
  })

  it('names an index from the day before as the day before, never as yesterday', () => {
    const recovery = recoveryFixture({
      index: { asOfDate: '2026-09-21' }, restingHeartRate: { asOfDate: '2026-09-20' }, hrv: { asOfDate: '2026-09-21' },
    })
    const html = renderRecovery({ recovery, today: '2026-09-22', finished: true })
    expect(html).toContain('<h2 class="dash-card-title"><strong>Recovery</strong> <span>the day before</span></h2>')
    expect(html).not.toContain('yesterday')
  })

  it('names a gauge\'s own day in the finished forms too', () => {
    const recovery = recoveryFixture({ index: { value: null, asOfDate: null }, restingHeartRate: { asOfDate: '2026-09-22' }, hrv: { asOfDate: '2026-09-21' } })
    const html = renderRecovery({ recovery, today: '2026-09-22', finished: true })
    expect(html).toContain('<span class="glance-asof">that day</span>')
    expect(html).toContain('<span class="glance-asof">the day before</span>')
    expect(html).not.toMatch(/>(today|yesterday)</)
  })

  it('says an unscored day and a missing gauge as over, and its strip runs to that day', () => {
    const recovery = recoveryFixture({ index: { value: null }, hrv: { value: null } })
    const html = renderRecovery({ recovery, today: '2026-09-22', finished: true })
    expect(html).toContain('<p class="dash-recovery-words">Not enough readings to score.</p>')
    expect(html).toContain('<p class="glance-empty">No reading</p>')
    expect(html).toContain('<p class="dash-caption">the 7 days up to that day</p>')
    expect(sparklineProps?.label).toBe('Recovery index, the 7 days up to that day')
    expect(html).not.toMatch(/last 7|yet/)
  })

  it('keeps today and yesterday on today\'s own page', () => {
    const recovery = recoveryFixture({ index: { asOfDate: '2026-09-22' } })
    expect(renderRecovery({ recovery })).toContain('<span>yesterday</span>')
    expect(renderRecovery()).toContain('<span>today</span>')
  })
})

function dayFixture(over: { steps?: Partial<GlanceFigure>, stepsPace?: GlanceDay['stepsPace'] } = {}): GlanceDay {
  const day = glanceBody().day
  return {
    ...day,
    steps: { ...day.steps, ...over.steps },
    stepsPace: 'stepsPace' in over ? over.stepsPace! : day.stepsPace,
  }
}

// IntradayHeartRate reads useSession (a useQuery) even though this file never lets that query
// resolve: a QueryClientProvider is enough for renderToStaticMarkup, which never runs the effects
// that would actually fetch. The same device heart-rate-card.test.tsx and glance-page.test.tsx use.
function renderToday(props: Partial<Parameters<typeof TodayCard>[0]> = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider lng="en">
        <TodayCard day={dayFixture()} span={8} today={TODAY} timezone="UTC" {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  )
}

describe('TodayCard', () => {
  it('says the pace against the usual by the last reading\'s time', () => {
    const day = dayFixture({ stepsPace: { center: 5900, low: 5000, high: 6800, thin: false, value: 5900, atMs: Date.UTC(2026, 8, 23, 11, 52), standing: 'ahead' } })
    const html = renderToday({ day, timezone: 'Europe/Amsterdam' })
    expect(html).toContain('Ahead of your usual pace')
    expect(html).toContain('usual by 13:52 is between 5,000 and 6,800')
    expect(html).toContain('class="dash-pace is-ahead"')
  })

  it('says the one value when both ends of the usual print the same', () => {
    const day = dayFixture({ stepsPace: { center: 5900, low: 5899.8, high: 5900.2, thin: false, value: 5900, atMs: Date.UTC(2026, 8, 23, 11, 52), standing: 'on' } })
    expect(renderToday({ day, timezone: 'Europe/Amsterdam' })).toContain('usual by 13:52 is 5,900</p>')
  })

  // The low end is the middle minus a spread, so on an early hour it can fall under zero.
  it('never says a usual below zero steps', () => {
    const day = dayFixture({ stepsPace: { center: 500, low: -300, high: 1300, thin: false, value: 400, atMs: Date.UTC(2026, 8, 23, 6, 0), standing: 'on' } })
    expect(renderToday({ day, timezone: 'Europe/Amsterdam' })).toContain('usual by 08:00 is between 0 and 1,300')
  })

  it('behind is plain text, never the warning colour', () => {
    const day = dayFixture({ stepsPace: { center: 5900, low: 5000, high: 6800, thin: false, value: 5900, atMs: 0, standing: 'behind' } })
    expect(renderToday({ day })).not.toContain('is-out')
  })

  it('falls back to the so-far line without a pace', () => {
    const html = renderToday({ day: dayFixture({ stepsPace: null }) })
    expect(html).toContain('so far; your usual day')
  })

  it('says behind in plain words, exactly, at the last reading\'s time', () => {
    const day = dayFixture({ stepsPace: { center: 5900, low: 5000, high: 6800, thin: false, value: 5900, atMs: Date.UTC(2026, 8, 23, 11, 52), standing: 'behind' } })
    const html = renderToday({ day, timezone: 'Europe/Amsterdam' })
    expect(html).toMatch(/<p id="[^"]+" class="dash-pace"><span class="dash-pace-word">Behind your usual pace<\/span> · usual by 13:52 is between 5,000 and 6,800<\/p>/)
  })

  // T2: steps and active minutes side by side on one line, each a label over its figure. The pace
  // line is about steps, so it sits under the steps figure, not under both.
  it('puts steps and active minutes in one row, the pace line under the steps it judges', () => {
    expect(renderToday()).toMatch(new RegExp(
      '<div class="dash-today-figures">'
      + '<div><span class="label">Steps</span><div class="dash-headline-sm">4,820</div><p id="[^"]+" class="dash-pace">[^<]*</p></div>'
      + '<div><span class="label">Active minutes</span><div class="dash-headline-sm">18 <span class="glance-unit">min</span></div></div>'
      + '</div>',
    ))
  })

  it('labels the heart rate trace from midnight to now, and draws it compact', () => {
    const html = renderToday()
    expect(html).toContain('<span class="label">Heart rate · 00:00 → now</span>')
    // Only the heart rate trace reaches static markup here (the strip's Sparkline is the spy); its
    // host is the compact form's 84px rather than the full chart's 170.
    expect(chartHosts(html)).toBe(1)
    expect(html).toMatch(/<div role="img" aria-label="Heart rate today" aria-describedby="[^"]+" style="[^"]*height:84px/)
  })

  it('draws no visible show-numbers control, and keeps each chart\'s table for assistive tech', () => {
    const html = renderToday()
    expect(html).not.toContain('chart-table-toggle')
    expect(chartHosts(html)).toBe(1)
    expect(srTables(html)).toBe(1)
    expect(sparklineProps?.tableToggle).toBe(false)
  })

  it('hands the steps strip its band, band labels, dots and the server\'s verdicts', () => {
    const base = dayFixture()
    const day = dayFixture({ steps: { strip: base.steps.strip.map((d, i) => ({ ...d, standing: i === 1 ? 'below' as const : null })) } })
    renderToday({ day })
    expect(sparklineProps?.baseline).toEqual(day.steps.baseline)
    expect(sparklineProps?.bandLabels).toEqual({ low: '8,000', high: '9,500' })
    expect(sparklineProps?.dots).toBe(true)
    expect(sparklineProps?.pointStandings).toEqual([null, 'below', null, null, null, null, null])
  })

  it('hands the steps strip each day\'s judgement, for its dot\'s tone', () => {
    const base = dayFixture()
    const day = dayFixture({ steps: { strip: base.steps.strip.map((d, i) => ({ ...d, standing: i === 1 ? 'below' as const : null, judged: i === 1 ? 'worse' as const : null })) } })
    renderToday({ day })
    expect(sparklineProps?.pointJudged).toEqual([null, 'worse', null, null, null, null, null])
  })

  // F12: the strip is described by the line printed above it, by id, never by a second hidden
  // sentence that could say it differently.
  it('describes the steps strip by the line it prints, and prints no hidden copy', () => {
    const html = renderToday({ day: dayFixture({ stepsPace: null }) })
    const id = /<p id="([^"]+)" class="dash-pace">so far; your usual day/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(sparklineDescribedBy).toBe(id)
    expect(html).not.toMatch(/<p class="sr-only" id="[^"]+">so far/)
  })

  it('hands the steps strip each day\'s own band, the band its dot was judged against', () => {
    const base = dayFixture()
    const day = dayFixture({ steps: { strip: base.steps.strip.map((d, i) => ({ ...d, band: { center: 8000 + i, low: 7000 + i, high: 9000 + i, thin: false } })) } })
    renderToday({ day })
    expect(sparklineProps?.bands).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => ({ low: 7000 + i, high: 9000 + i })))
    // The labels still name the day shown, as the card's own "usual" words do.
    expect(sparklineProps?.baseline).toEqual(day.steps.baseline)
  })

  // Task 19b: with no pace verdict AND no usual line to fall back to (no baseline at all), there is
  // nothing to print - render no <p class="dash-pace"> at all, rather than an empty paragraph.
  it('renders no pace line at all when there is neither a verdict nor a usual to fall back to', () => {
    const day = dayFixture({ stepsPace: null, steps: { baseline: null } })
    expect(renderToday({ day })).not.toContain('dash-pace')
  })

  // Task 19a: `stepsPace.standing` can be null while the band is still present (no verdict before
  // 5% of the usual day has passed). That is not "no pace object" - the so-far fallback still has
  // to speak, exactly as it does with `stepsPace` null outright.
  it('falls back to the so-far line when the pace has a band but no verdict yet', () => {
    const day = dayFixture({ stepsPace: { center: 900, low: 700, high: 1100, thin: false, value: 200, atMs: 0, standing: null } })
    const html = renderToday({ day })
    expect(html).toContain('so far; your usual day')
    expect(html).not.toContain('dash-pace-word')
  })

  it('hands the steps strip neither band nor labels on a thin baseline', () => {
    renderToday({ day: dayFixture({ steps: { baseline: { center: 8700, low: 8000, high: 9500, thin: true } } }) })
    expect(sparklineProps).not.toBeNull()
    expect(sparklineProps?.baseline).toBeUndefined()
    expect(sparklineProps?.bandLabels).toBeUndefined()
  })
})

describe('TodayFigures', () => {
  // renderToStaticMarkup runs no effect, so the card's own read never settles here.
  it('holds its place while it loads, with the names alone and out of a screen reader\'s way', () => {
    const waiting = /<div class="dash-minis dash-today-waiting" aria-hidden="true">(.*?)<\/div>/.exec(renderToday())?.[1]
    expect(waiting?.match(/class="dash-mini"/g)).toHaveLength(3)
    expect(waiting).toContain('Active energy')
    expect(waiting?.replace(/<[^>]+>/g, '')).not.toMatch(/\d/)
  })

  const figures = (day: Parameters<typeof TodayFigures>[0]['day'], finished = false, lng = 'en'): string => renderToStaticMarkup(
    <I18nProvider lng={lng}><TodayFigures day={day} finished={finished} /></I18nProvider>)
  const texts = (html: string) => [...html.matchAll(/<span class="dash-mini">(.*?)<\/span>(?=<span class="dash-mini">|<\/div>)/g)]
    .map((m) => m[1]!.replace(/<[^>]+>/g, '').replaceAll('\u00a0', ' '))
  const outside = activityDayBody({
    distance: { value: 9_100_000, standing: 'above', judged: 'better' }, activeEnergy: { value: 320, standing: 'below', judged: 'worse' },
  })

  it('shows today\'s three figures so far', () => {
    expect(texts(figures(activityDayBody()))).toEqual(['Distance 4.2 km', 'Active energy 310 kcal', 'Active Zone Minutes 22 min'])
    expect(texts(figures(activityDayBody(), false, 'nl'))).toEqual(['Afstand 4,2 km', 'Actieve energie 310 kcal', 'Actieve zoneminuten 22 min'])
  })

  // 310 kcal against a usual from 450 is no shortfall while the day still runs. The server judges no
  // running day; the card would not print a verdict on one either.
  it('has no verdict on a running day, however low', () => {
    expect(figures(activityDayBody())).not.toContain('dash-mini-note')
    expect(figures(outside)).not.toContain('dash-mini-note')
  })

  it('prints a verdict on a finished day only outside the usual, in its tone', () => {
    const html = figures(outside, true, 'nl')
    expect(html).toContain('<span class="dash-mini-note better"> boven je gebruikelijke bereik</span>')
    expect(html).toContain('<span class="dash-mini-note worse"> onder je gebruikelijke bereik</span>')
    expect(figures(activityDayBody({ distance: { standing: 'within' } }), true)).not.toContain('dash-mini-note')
  })

  it('leaves a missing figure out, and the row when all three are', () => {
    expect(texts(figures(activityDayBody({ activeEnergy: { value: null } })))).toEqual(['Distance 4.2 km', 'Active Zone Minutes 22 min'])
    expect(texts(figures(activityDayBody({ zoneMinutes: { fatBurn: 0, cardio: 0, peak: 0 } })))).toContain('Active Zone Minutes 0 min')
    expect(figures(activityDayBody({ distance: { value: null }, activeEnergy: { value: null }, zoneMinutes: null }))).toBe('')
    expect(figures(undefined)).toBe('')
  })
})

function renderWeek(props: Partial<Parameters<typeof WeekCard>[0]> = {}, lng = 'en'): string {
  return renderToStaticMarkup(
    <I18nProvider lng={lng}>
      <WeekCard glance={glanceBody()} span={4} {...props} />
    </I18nProvider>,
  )
}

describe('TodayCard on a finished day', () => {
  // Tuesday the 22nd, over: 9,840 steps against a whole usual day of 6,800 - 10,400.
  function finishedDay(over: { steps?: Partial<GlanceFigure> } = {}): GlanceDay {
    return dayFixture({
      steps: { value: 9840, partial: false, standing: 'above', judged: 'better', baseline: { center: 8600, low: 6800, high: 10400, thin: false }, ...over.steps },
      stepsPace: null,
    })
  }
  const renderFinished = (day: GlanceDay = finishedDay()) =>
    renderToday({ day, today: '2026-09-22', timezone: 'Europe/Amsterdam', finished: true })

  beforeEach(() => { heartRateProps = null })

  it('is titled That day, with the date beside it', () => {
    expect(renderFinished()).toContain('<h2 class="dash-card-title"><strong>That day</strong> <span>Tuesday, September 22</span></h2>')
  })

  // F12: the words every figure's verdict uses (usualLine), in the tone of the server's judgement
  // (F6): more steps than usual is better, so green.
  it('gives the whole day\'s verdict with the usual range, and no pace', () => {
    const html = renderFinished()
    expect(html).toMatch(/<p id="[^"]+" class="dash-pace better">above your usual 6,800 – 10,400<\/p>/)
    expect(html.match(/class="dash-pace/g)).toHaveLength(1)
    expect(html).not.toContain('usual by')
    expect(html).not.toContain('so far')
  })

  // The dashboard's rule: a verdict is printed only when the figure is outside its usual. A day
  // within it prints nothing, and the strip is described by the within sentence out of sight.
  it('words a below verdict, and prints nothing for a day within its usual', () => {
    const below = renderFinished(finishedDay({ steps: { value: 5000, standing: 'below', judged: 'worse' } }))
    expect(below).toMatch(/<p id="[^"]+" class="dash-pace worse">below your usual 6,800 – 10,400<\/p>/)
    const within = renderFinished(finishedDay({ steps: { value: 8000, standing: 'within', judged: null } }))
    expect(within).not.toContain('dash-pace')
    expect(within).toMatch(/<p class="sr-only" id="[^"]+">within your usual 6,800 – 10,400<\/p>/)
  })

  it('says a thin baseline is not a usual yet, rather than a verdict', () => {
    const html = renderFinished(finishedDay({ steps: { standing: null, judged: null, baseline: { center: 8600, low: 6800, high: 10400, thin: true } } }))
    expect(html).toMatch(/<p id="[^"]+" class="dash-pace">not enough history for a usual yet<\/p>/)
  })

  it('never words a pace on a finished day, even handed one', () => {
    const day = { ...finishedDay(), stepsPace: { center: 5900, low: 5000, high: 6800, thin: false, value: 5900, atMs: 0, standing: 'ahead' as const } }
    const html = renderFinished(day)
    expect(html).not.toContain('Ahead of your usual pace')
    expect(html).toContain('above your usual 6,800 – 10,400')
    // With no verdict to lead with (a thin baseline), the pace must still not speak.
    const thin = { ...finishedDay({ steps: { standing: null, judged: null, baseline: { center: 8600, low: 6800, high: 10400, thin: true } } }), stepsPace: day.stepsPace }
    const thinHtml = renderFinished(thin)
    expect(thinHtml).not.toContain('Ahead of your usual pace')
    expect(thinHtml).toMatch(/<p id="[^"]+" class="dash-pace">not enough history for a usual yet<\/p>/)
  })

  it('labels the heart rate trace 00:00 to 24:00 and runs it from midnight to the next midnight', () => {
    const html = renderFinished()
    expect(html).toContain('<span class="label">Heart rate · 00:00 → 24:00</span>')
    expect(html).toMatch(/<div role="img" aria-label="Heart rate that day"/)
    // Amsterdam is UTC+2 on both midnights.
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 8, 21, 22, 0))
    expect(heartRateProps?.endMs).toBe(Date.UTC(2026, 8, 22, 22, 0))
  })

  // A day lived in Amsterdam (UTC+2) and viewed from Tokyo: the trace still runs from Amsterdam's
  // midnight to the next, and its clock times are read at +120, because the day is already recorded.
  it('draws a finished day in the zone it was recorded in, whatever zone it is viewed from', () => {
    const base = finishedDay()
    const day = { ...base, heartRate: { ...base.heartRate, offsetMinutes: 120 } }
    renderToday({ day, today: '2026-09-22', timezone: 'Asia/Tokyo', homeTimezone: 'Europe/Amsterdam', finished: true })
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 8, 21, 22, 0))
    expect(heartRateProps?.endMs).toBe(Date.UTC(2026, 8, 22, 22, 0))
    // The home zone explains the recorded offset, so the day is read in it, not at a fixed +120.
    expect(heartRateProps?.timeZone).toBe('Europe/Amsterdam')
    expect(heartRateProps?.offsetMinutes).toBeNull()
  })

  // Neither the effective zone (Tokyo) nor home (New York) was at +120 that day: the fixed offset
  // is all there is to read the day in.
  it('falls back to the fixed offset when neither zone explains the day', () => {
    const base = finishedDay()
    const day = { ...base, heartRate: { ...base.heartRate, offsetMinutes: 120 } }
    renderToday({ day, today: '2026-09-22', timezone: 'Asia/Tokyo', homeTimezone: 'America/New_York', finished: true })
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 8, 21, 22, 0))
    expect(heartRateProps?.endMs).toBe(Date.UTC(2026, 8, 22, 22, 0))
    expect(heartRateProps?.offsetMinutes).toBe(120)
    expect(heartRateProps?.timeZone).toBeNull()
  })

  // The clocks go back in Amsterdam on 25 October 2026: at home that day is 25 hours, 00:00 CEST
  // (22:00Z the day before) to 00:00 CET (23:00Z), and a fixed +120 window would clip its last hour.
  it('keeps a finished daylight saving day at home its 25 hours', () => {
    const base = finishedDay()
    const day = { ...base, heartRate: { ...base.heartRate, offsetMinutes: 120 } }
    renderToday({ day, today: '2026-10-25', timezone: 'Europe/Amsterdam', homeTimezone: 'Europe/Amsterdam', finished: true })
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 9, 24, 22, 0))
    expect(heartRateProps?.endMs).toBe(Date.UTC(2026, 9, 25, 23, 0))
    expect(heartRateProps?.timeZone).toBe('Europe/Amsterdam')
  })

  // Today is where the person is: the day still running starts at the effective zone's midnight
  // and reads its clock there, whatever offset its readings so far carry.
  it('keeps the day still running in the effective zone, even when its readings name an offset', () => {
    const base = dayFixture()
    const day = { ...base, heartRate: { ...base.heartRate, offsetMinutes: 120 } }
    renderToday({ day, timezone: 'Asia/Tokyo' })
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 8, 22, 15, 0))
    expect(heartRateProps?.offsetMinutes).toBeNull()
  })

  it('leaves the trace\'s end to its last reading on today\'s own card', () => {
    renderToday({ timezone: 'Europe/Amsterdam' })
    expect(heartRateProps?.startMs).toBe(Date.UTC(2026, 8, 22, 22, 0))
    expect(heartRateProps?.endMs).toBeUndefined()
  })

  it('names the workouts list as that day\'s', () => {
    const run = { id: 'r', sourceId: 'watch', startMs: 0, endMs: 1, startOffsetMinutes: 0, endOffsetMinutes: 0, localDate: '2026-09-22',
      attrs: { exerciseType: 'RUNNING' }, excluded: false, excludeReason: null, sources: ['watch'], alternateIds: [] }
    const html = renderFinished({ ...finishedDay(), workouts: [run] })
    expect(html).toContain('<span class="label">That day&#x27;s activities</span>')
  })

  it('words a missing figure and the strip as over', () => {
    const day = finishedDay()
    const html = renderFinished({ ...day, activeMinutes: { ...day.activeMinutes, value: null } })
    expect(html).toMatch(/<div class="dash-headline-sm">No reading <span class="glance-unit">/)
    expect(html).toMatch(/<p id="[^"]+" class="dash-caption">the 7 days up to that day<\/p>/)
    expect(sparklineProps?.label).toBe('Steps, the 7 days up to that day')
    expect(html).not.toMatch(/last 7|No reading yet/)
  })

  it('says today nowhere', () => {
    // Text and accessible names only: the markup's own class names (dash-today-figures) are not words.
    expect(renderFinished().match(/(?:>[^<]*|aria-label="[^"]*)(?:[Tt]oday|so far|→ now)/g)).toBeNull()
  })
})

describe('WeekCard', () => {
  it('shows each row\'s per-day average with its bars, and leaves out a row with no data', () => {
    const g = { ...glanceBody(), week: { steps: { perDay: 8205.4, days: 6, total: 49232 }, activeMinutes: { perDay: 36, days: 6, total: 216 }, asleep: null } }
    const html = renderWeek({ glance: g })
    expect(html).toContain('8,205')
    expect(html).toContain('36 min')
    expect(html).not.toContain('week-bars is-sleep')
  })

  it('names the average\'s basis for a screen reader: finished days only', () => {
    const html = renderWeek()
    expect(html).toContain('today not counted')
  })

  it('labels the sleep row\'s bars as including last night, distinct from the steps row\'s days label', () => {
    const g = { ...glanceBody(), week: { steps: { perDay: 8000, days: 6, total: 48000 }, activeMinutes: null, asleep: { perDay: 393, days: 7, total: 2751 } } }
    const html = renderWeek({ glance: g })
    expect(html).toContain('aria-label="Time asleep, last 7 nights; the average includes last night"')
    expect(html).toContain('aria-label="Steps, last 7 days; the average counts finished days only, today not counted"')
  })

  // T2: steps and active time lead with the week's total, the per-day average after it; sleep keeps
  // the per-night average alone.
  it('shows the seven-day total with the per-day average after it, and sleep per night only', () => {
    const g = { ...glanceBody(), week: {
      steps: { perDay: 8205.4, days: 6, total: 57432 },
      activeMinutes: { perDay: 36.2, days: 6, total: 252 },
      asleep: { perDay: 418, days: 7, total: 2926 },
    } }
    const html = renderWeek({ glance: g })
    expect(html).toContain('<div class="dash-week-figure"><span class="dash-week-value">57,432</span> <span class="dash-week-per">· 8,205 a day</span></div>')
    expect(html).toContain('<div class="dash-week-figure"><span class="dash-week-value">4h 12m</span> <span class="dash-week-per">· 36 min a day</span></div>')
    expect(html).toContain('<div class="dash-week-figure"><span class="dash-week-value">6h 58m</span> <span class="dash-week-per">a night</span></div>')
  })

  it('writes the week\'s durations with a Dutch hour, "u"', () => {
    const g = { ...glanceBody(), week: {
      steps: { perDay: 8205.4, days: 6, total: 57432 },
      activeMinutes: { perDay: 36.2, days: 6, total: 252 },
      asleep: { perDay: 418, days: 7, total: 2926 },
    } }
    const values = [...renderWeek({ glance: g }, 'nl').matchAll(/<span class="dash-week-value">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(values).toEqual(['57.432', '4u 12m', '6u 58m'])
  })

  // The dot between the total and the per-day average has to come from the catalogue, not a
  // literal in the component, so a translator can change or drop it: overriding the key here and
  // seeing the override land is what a hardcoded `· ${row.per}` in WeekCard.tsx could never pass.
  // Task 19b: a screen reader gets each bar's own day and value, not just the row's one label -
  // the steps strip's first day (Thu 17 Sep, 8,900) and last (today, Wed 23 Sep, 4,820), formatted
  // the same way the row's own figures print (a plain count, no unit).
  it('gives the steps strip\'s bars their day and value in words', () => {
    const html = renderWeek()
    expect(html).toContain('aria-label="Thursday, September 17: Steps 8,900"')
    expect(html).toContain('aria-label="Wednesday, September 23: Steps 4,820"')
  })

  // The active minutes row formats each bar's value the way its own per-day figure prints
  // ("36 min a day"), not the plain count the steps row uses.
  it('gives the active minutes strip\'s bars a minutes unit, not a bare count', () => {
    const g = { ...glanceBody(), week: { steps: null, activeMinutes: { perDay: 30, days: 6, total: 180 }, asleep: null },
      day: { ...glanceBody().day, activeMinutes: { ...glanceBody().day.activeMinutes, strip: glanceBody().day.steps.strip.map((d) => ({ ...d, value: d.value === null ? null : 30 })) } } }
    const html = renderWeek({ glance: g })
    expect(html).toContain('aria-label="Thursday, September 17: Active 30 min"')
  })

  // A finished day's week counts that day too (the server's weekOfFinished for every row), so the
  // today-not-counted wording would be false there.
  it('names a finished day\'s average as counting every day shown', () => {
    const html = renderWeek({ glance: { ...glanceBody(), finished: true } })
    expect(html).toContain('aria-label="Steps, the 7 days up to that day; the average counts every day shown"')
    expect(html).not.toContain('today not counted')
  })

  it('is titled That week on a finished day, the 7 days up to that day', () => {
    const html = renderWeek({ glance: { ...glanceBody(), finished: true } })
    expect(html).toContain('<h2 class="dash-card-title"><strong>That week</strong> <span>the 7 days up to that day</span></h2>')
    expect(renderWeek()).toContain('<h2 class="dash-card-title"><strong>This week</strong> <span>last 7 days</span></h2>')
  })

  it("names a finished day's sleep average as including that night, not last night", () => {
    const g = { ...glanceBody(), finished: true, week: { steps: null, activeMinutes: null, asleep: { perDay: 393, days: 7, total: 2751 } } }
    const html = renderWeek({ glance: g })
    expect(html).toContain('aria-label="Time asleep, the 7 nights up to that day; the average includes that night"')
    expect(html).not.toContain('last night')
  })

  it('reads the total/per-day separator from the translation, not a literal', () => {
    const i18n = initI18n('en')
    i18n.addResourceBundle('en', 'translation', { glance: { week: { totalPer: '~ {{per}}' } } }, true, true)
    const g = { ...glanceBody(), week: { steps: { perDay: 8205.4, days: 6, total: 57432 }, activeMinutes: null, asleep: null } }
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}><WeekCard glance={g} span={4} /></I18nextProvider>,
    )
    expect(html).toContain('<span class="dash-week-per">~ 8,205 a day</span>')
  })
})

// M9c: a dot on any of the three strips opens the day it stands for. The card owns which day that
// is not (the day already shown) and the words; Sparkline's own suite pins what it does with them.
describe('the strips open their days', () => {
  beforeEach(() => { sparklineProps = null })

  const cards = [
    ['NightCard', (onOpenDay?: (day: string) => void) => renderNight({ onOpenDay })],
    ['RecoveryCard', (onOpenDay?: (day: string) => void) => renderRecovery({ onOpenDay })],
    ['TodayCard', (onOpenDay?: (day: string) => void) => renderToday({ onOpenDay })],
  ] as const

  for (const [name, renderCard] of cards) {
    it(`${name}: a clicked dot opens its day, and says so in the tooltip, but not on the day shown`, () => {
      const open = vi.fn()
      renderCard(open)
      sparklineProps!.onPointClick!('2026-09-20')
      expect(open.mock.calls).toEqual([['2026-09-20']])
      expect(sparklineProps!.opensDay?.current).toBe(TODAY)
      expect(sparklineProps!.opensDay?.tail).toBe('Open this day')
      expect(sparklineProps!.opensDay?.idle).toBe('Tap a day to open it')
      expect(sparklineProps!.opensDay?.named('Sunday, September 20')).toBe('Open Sunday, September 20')
    })

    it(`${name}: without somewhere to open a day, the strip is not an opener`, () => {
      renderCard(undefined)
      expect(sparklineProps!.onPointClick).toBeUndefined()
      expect(sparklineProps!.opensDay).toBeUndefined()
    })
  }
})

describe('WeekCard opens a bar\'s day', () => {
  it('names each bar in words and opens it, except the day shown', () => {
    const html = renderWeek({ onOpenDay: vi.fn() })
    expect(html).toContain('aria-label="Open Thursday, September 17: Steps 8,900"')
    // The last bar is the day shown: named, but not a button.
    expect(html).toContain('<span class="week-bar-slot" role="img" aria-label="Wednesday, September 23: Steps 4,820"')
    expect(html).not.toContain('aria-label="Open Wednesday, September 23')
    expect(html).not.toContain('<title>')
  })

  it('draws no buttons without somewhere to open a day', () => {
    expect(renderWeek()).not.toContain('<button')
  })
})

// The hidden table is the only place this card says a stage's clock time.
describe('the night card on a night the clocks change', () => {
  const lastRow = (html: string) => [...html.matchAll(/<tr>.*?<\/tr>/g)].at(-1)![0].replace(/<[^>]+>/g, ' ')
  const night = (startMs: number, endMs: number, startOffsetMinutes: number, endOffsetMinutes: number, offsetChangeAtMs: number | null) => ({
    ...sleepFixture(), startMs, endMs, startOffsetMinutes, endOffsetMinutes, offsetChangeAtMs,
    segments: [{ stage: 'LIGHT', startMs, endMs }],
  })

  it('ends its table at the wake time in autumn and in spring', () => {
    const autumn = night(Date.UTC(2026, 9, 24, 21), Date.UTC(2026, 9, 25, 6), 120, 60, Date.UTC(2026, 9, 25, 1))
    expect(lastRow(renderNight({ sleep: { ...autumn, localDate: '2026-10-25' } }))).toMatch(/23:00\s+07:00\s+Light\s+9h 00m/)
    const spring = night(Date.UTC(2026, 2, 28, 22), Date.UTC(2026, 2, 29, 5), 60, 120, Date.UTC(2026, 2, 29, 1))
    expect(lastRow(renderNight({ sleep: { ...spring, localDate: '2026-03-29' } }))).toMatch(/23:00\s+07:00\s+Light\s+7h 00m/)
  })
})
