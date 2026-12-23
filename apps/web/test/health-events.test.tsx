// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentProps } from 'react'
import { I18nProvider } from '../src/i18n/index.js'
import type { HealthEvent } from '../src/data/periodTypes.js'
import { HealthEvents } from '../src/pages/health/HealthEvents.js'
import { HEALTH_PERIOD_YEAR } from './fixtures/healthPeriod.js'

function render(events: HealthEvent[], lng = 'en', o: Partial<ComponentProps<typeof HealthEvents>> = {}) {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider lng={lng}><HealthEvents events={events} range="month" expanded={false} onToggle={() => {}} {...o} /></I18nProvider>,
  )
  return host
}

const spaced = (text: string | null | undefined) => text?.replace(/[\u00a0\u2009\u202f]/g, ' ')
/** Each row as its parts, in reading order. */
const rows = (host: HTMLElement) => [...host.querySelectorAll('.night-row-main')]
  .map((row) => [...row.children].map((part) => spaced(part.textContent)))

const MINUTE = 60_000
const ecg = (patch: Partial<HealthEvent> = {}): HealthEvent => ({
  id: 'ecg', kind: 'ecg', localDate: '2026-08-18',
  startedAtMs: Date.parse('2026-08-18T09:05:00Z'), startedAtOffsetMinutes: 120,
  endedAtMs: Date.parse('2026-08-18T09:05:30Z'), endedAtOffsetMinutes: 120,
  result: 'NORMAL_SINUS_RHYTHM', heartRateBpm: 72, ...patch,
})
const alert = (start: string, end: string, offsets: [number, number] = [120, 120]): HealthEvent => {
  const startedAtMs = Date.parse(`${start}:00Z`) - offsets[0] * MINUTE
  return {
    id: 'alert', kind: 'irregular_rhythm', localDate: start.slice(0, 10), startedAtMs, startedAtOffsetMinutes: offsets[0],
    endedAtMs: Date.parse(`${end}:00Z`) - offsets[1] * MINUTE, endedAtOffsetMinutes: offsets[1], result: null, heartRateBpm: null,
  }
}

// The eight values of Google's v4 discovery document.
const RESULTS: [string, string, string][] = [
  ['NORMAL_SINUS_RHYTHM', 'Normal sinus rhythm', 'Normaal sinusritme'],
  ['ATRIAL_FIBRILLATION', 'Atrial fibrillation', 'Atriumfibrilleren'],
  ['INCONCLUSIVE', 'Inconclusive', 'Niet eenduidig'],
  ['INCONCLUSIVE_HIGH_HEART_RATE', 'Inconclusive: high heart rate', 'Niet eenduidig: hoge hartslag'],
  ['INCONCLUSIVE_LOW_HEART_RATE', 'Inconclusive: low heart rate', 'Niet eenduidig: lage hartslag'],
  ['UNREADABLE', 'Unreadable', 'Onleesbaar'],
  ['NOT_ANALYZED', 'Not analysed', 'Niet geanalyseerd'],
  ['RESULT_CLASSIFICATION_UNSPECIFIED', 'No result given', 'Geen uitslag opgegeven'],
]
// A value Google may add, the names every object inherits, a key of the catalogue's own, a path into it, and none.
const UNKNOWN = ['SINUS_BRADYCARDIA', 'constructor', 'toString', '__proto__', 'unknown', 'result.INCONCLUSIVE', '', null]

describe('HealthEvents', () => {
  it.each(RESULTS)('words the recorded result %s', (result, en, nl) => {
    expect(rows(render([ecg({ result })]))[0]![2]).toBe(en)
    expect(rows(render([ecg({ result })], 'nl'))[0]![2]).toBe(nl)
  })

  it.each(UNKNOWN)('says it does not recognise %s, printing neither it nor a key', (result) => {
    expect(rows(render([ecg({ result })]))).toEqual([['Tue, Aug 18', '11:05', 'Result not recognised', '72 bpm']])
    expect(rows(render([ecg({ result })], 'nl'))).toEqual([['di 18 aug', '11:05', 'Uitslag niet herkend', '72 bpm']])
  })

  it('dates an ECG by its own offset, with its rate, and ends the row at the result without one', () => {
    // 23:30 UTC is the next day at +2 and the same evening at -7: the row reads neither UTC nor the reader's zone.
    const startedAtMs = Date.parse('2026-08-18T23:30:00Z')
    expect(rows(render([
      ecg({ id: 'a', startedAtMs, startedAtOffsetMinutes: 120, localDate: '2026-08-19' }),
      ecg({ id: 'b', startedAtMs, startedAtOffsetMinutes: -420, heartRateBpm: null }),
    ]))).toEqual([
      ['Wed, Aug 19', '01:30', 'Normal sinus rhythm', '72 bpm'],
      ['Tue, Aug 18', '16:30', 'Normal sinus rhythm'],
    ])
  })

  it('gives an alert the start and end of its interval', () => {
    const inOneDay = [alert('2026-08-18T13:10', '2026-08-18T15:40')]
    expect(rows(render(inOneDay))).toEqual([['Tue, Aug 18', '13:10 – 15:40', 'Irregular rhythm notification']])
    expect(rows(render(inOneDay, 'nl'))).toEqual([['di 18 aug', '13:10 – 15:40', 'Melding van een onregelmatig ritme']])
  })

  it('names both dates when an alert crosses midnight, each end by its own offset', () => {
    const night = [alert('2026-08-18T23:40', '2026-08-19T02:25')]
    expect(rows(render(night))).toEqual([['Tue, Aug 18', '23:40 – Wed, Aug 19 02:25', 'Irregular rhythm notification']])
    expect(rows(render(night, 'nl'))[0]!.slice(0, 2)).toEqual(['di 18 aug', '23:40 – wo 19 aug 02:25'])
    // On the start's offset this one would end the next day at 00:10; on its own it ends the same evening.
    expect(rows(render([alert('2026-10-25T22:30', '2026-10-25T23:10', [120, 60])]))[0]![1]).toBe('22:30 – 23:10')
  })

  it('gives an alert without a stored end its date and no moment', () => {
    expect(rows(render([{ ...alert('2026-08-18T13:10', '2026-08-18T15:40'), endedAtMs: null, endedAtOffsetMinutes: null }])))
      .toEqual([['Tue, Aug 18', 'Irregular rhythm notification']])
  })

  it('lists the read\'s events in its order under their months, each heading its month alone', () => {
    const host = render(HEALTH_PERIOD_YEAR.events, 'en', { range: 'year' })
    expect(rows(host)).toEqual([
      ['Sat, Jun 20', '21:05', 'Inconclusive'],
      ['Wed, May 6', '08:15', 'Atrial fibrillation', '97 bpm'],
      ['Tue, May 5', '23:40 – Wed, May 6 02:25', 'Irregular rhythm notification'],
      ['Wed, Feb 11', '07:40', 'Normal sinus rhythm', '64 bpm'],
    ])
    expect([...host.querySelectorAll('.period-list-heading')].map((heading) => heading.textContent)).toEqual(['June', 'May', 'February'])
    expect(render(HEALTH_PERIOD_YEAR.events).querySelector('.period-list-heading')).toBeNull()
  })

  // Every class a row carries, so a tone, a dot or a mark under any name fails here.
  it('gives a row its date, time, result and rate and nothing else', () => {
    const host = render(HEALTH_PERIOD_YEAR.events)
    const plain = ['night-row-date', 'night-row-clock', 'session-row-type']
    expect([...host.querySelectorAll('.period-list-items > *')].map((row) => [...row.querySelectorAll('*')].map((part) => part.className))).toEqual([
      ['night-row-main', ...plain],
      ['night-row-main', ...plain, 'session-row-stats'],
      ['night-row-main', ...plain],
      ['night-row-main', ...plain, 'session-row-stats'],
    ])
    expect(new Set([...host.querySelectorAll('.period-list-items > *')].map((row) => row.className))).toEqual(new Set(['night-row']))
    expect(host.textContent).not.toContain('✦')
  })

  it('is titled, and closes on whose record it is', () => {
    for (const [lng, title, foot] of [
      ['en', 'ECG and rhythm alerts', 'This is what your device recorded. Hælan does not assess it.'],
      ['nl', 'ECG en ritmemeldingen', 'Dit is wat je apparaat heeft vastgelegd. Hælan beoordeelt het niet.'],
    ] as const) {
      const card = render([ecg()], lng).querySelector('section.card')!
      expect(card.querySelector(':scope > .label')?.textContent).toBe(title)
      expect(card.lastElementChild?.textContent).toBe(foot)
    }
  })

  it('shows seven of eight, and a button that names how many it shows', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ecg({ id: `ecg-${i}` }))
    const host = render(eight)
    expect(rows(host)).toHaveLength(7)
    expect(host.querySelector('.period-list-toggle')?.textContent).toBe('Show all 8 ECGs and alerts')
    expect(render(eight, 'nl').querySelector('.period-list-toggle')?.textContent).toBe('Toon alle 8 ECG\'s en meldingen')
    expect(rows(render(eight, 'en', { expanded: true }))).toHaveLength(8)
    expect(render(eight.slice(1)).querySelector('.period-list-toggle')).toBeNull()
  })

  it('draws nothing without events', () => {
    expect(render([]).innerHTML).toBe('')
  })
})
