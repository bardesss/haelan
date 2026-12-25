// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CHART_VARS } from '../src/charts/tokens.js'
import { I18nProvider } from '../src/i18n/index.js'
import { RecordPanel } from '../src/pages/records/RecordPanel.js'
import { RecordTile } from '../src/pages/records/RecordTile.js'
import { recordKey } from '../src/pages/records/recordsText.js'
import type { AnyRecord } from '../src/pages/records/recordsText.js'
import { ALL_TIME, TODAY, dayRecord, workoutRecord } from './fixtures/allTime.js'

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const variable of CHART_VARS) document.documentElement.style.setProperty(variable, '#000000')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

const STEPS: AnyRecord = { of: 'day', record: ALL_TIME.records[0]! }
const CLIMB: AnyRecord = { of: 'session', record: ALL_TIME.sessionRecords[0]! }

function Tiles({ records }: { records: AnyRecord[] }) {
  const [opened, setOpened] = useState<string | null>(null)
  const onClose = () => setOpened(null)
  return (
    <>
      {records.map((of) => (
        <RecordTile key={recordKey(of)} of={of} from="2025-09-01" today={TODAY} isOpen={opened === recordKey(of)} onOpen={setOpened} onClose={onClose}
          panel={<RecordPanel of={of} today={TODAY} onClose={onClose} />} />
      ))}
    </>
  )
}
const mount = (records: AnyRecord[], lng = 'en') => act(() => {
  root.render(<QueryClientProvider client={new QueryClient()}><I18nProvider lng={lng}><Tiles records={records} /></I18nProvider></QueryClientProvider>)
})

const tiles = () => [...container.querySelectorAll<HTMLButtonElement>('.record-tile-button')]
const dialogs = () => [...container.querySelectorAll<HTMLElement>('[role="dialog"]')]
const said = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\u00a0/g, ' ')
/** A whole press, as a pointer makes one: down, up, click. */
const press = (node: Element) => act(() => {
  node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  node.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
})
/** Enter on a button is a click with no pointer. */
const enter = (node: HTMLElement) => act(() => { node.focus(); node.click() })
const best = () => [...container.querySelectorAll('.record-top li')]

describe('a record', () => {
  it('opens a record by click and by Enter, one at a time', () => {
    mount([STEPS, CLIMB])
    expect(tiles().map((tile) => tile.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
    press(tiles()[0]!)
    expect(dialogs().map((dialog) => dialog.getAttribute('aria-label'))).toEqual(['Steps, best day'])
    enter(tiles()[1]!)
    expect(dialogs().map((dialog) => dialog.getAttribute('aria-label'))).toEqual(['Most climb, running'])
    expect(tiles().map((tile) => tile.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
  })

  it('closes on Escape, on ✕, on a press outside and on a second press of its tile', () => {
    mount([STEPS])
    const [tile] = tiles()
    const ways = [
      () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }),
      () => press(container.querySelector('.point-panel-close')!),
      () => press(document.body),
      () => press(tile!),
    ]
    for (const close of ways) {
      press(tile!)
      expect(dialogs()).toHaveLength(1)
      close()
      expect(dialogs()).toHaveLength(0)
    }
  })

  it('gives the focus back to the tile', () => {
    mount([STEPS])
    enter(tiles()[0]!)
    enter(container.querySelector<HTMLElement>('.point-panel-close')!)
    expect(document.activeElement).toBe(tiles()[0])
  })

  it('lists the 3 best with a link each, ✦ on the first only', () => {
    mount([CLIMB])
    press(tiles()[0]!)
    expect(said(container.querySelector('.record-panel-label'))).toBe('Your 3 best')
    expect(best().map(said)).toEqual([
      '1309 m ✦Aug 25, 2026View workout', '279 mOct 5, 2025View workout', '344 mSep 14, 2025View workout',
    ])
  })

  it('says "Your best" and "Your 2 best" with fewer', () => {
    const marks = [{ localDate: '2026-08-01', value: 60_000 }, { localDate: '2026-08-02', value: 120_000 }]
    mount([{ of: 'session', record: workoutRecord('swim', 'longest', marks.slice(0, 1)) }])
    press(tiles()[0]!)
    expect(said(container.querySelector('.record-panel-label'))).toBe('Your best')
    expect(best()).toHaveLength(1)
    mount([{ of: 'session', record: workoutRecord('ride', 'longest', marks) }])
    press(tiles()[0]!)
    expect(said(container.querySelector('.record-panel-label'))).toBe('Your 2 best')
  })

  it('lists two workouts of one day as two', () => {
    const marks = [{ localDate: '2026-08-01', value: 60_000 }, { localDate: '2026-08-01', value: 120_000 }]
    mount([{ of: 'session', record: workoutRecord('ride', 'longest', marks) }])
    press(tiles()[0]!)
    expect([...container.querySelectorAll('.record-top a')].map((link) => link.getAttribute('href')))
      .toEqual(['/activity/ride-longest-1', '/activity/ride-longest-0'])
    expect(container.querySelectorAll('.record-panel tbody tr')).toHaveLength(2)
  })

  it('links a day to /?day= and a workout to its page', () => {
    mount([STEPS, CLIMB])
    press(tiles()[0]!)
    expect(container.querySelector('.record-top a')!.getAttribute('href')).toBe('/?day=2026-09-01')
    expect(said(container.querySelector('.record-top a'))).toBe('View day')
    press(tiles()[1]!)
    expect(container.querySelector('.record-top a')!.getAttribute('href')).toBe('/activity/c3')
  })

  it('says of how many days, and names the device only when there is one', () => {
    mount([STEPS, { of: 'day', record: dayRecord('floors', [{ localDate: '2026-01-08', value: 21 }], { days: 1200 }) }])
    press(tiles()[0]!)
    expect(said(container.querySelector('.record-panel-basis'))).toBe('Best of 4 days since Aug 30, 2026 · Pixel Watch')
    press(tiles()[1]!)
    expect(said(container.querySelector('.record-panel-basis'))).toBe('Best of 1,200 days since Jan 8, 2026')
    mount([CLIMB])
    press(tiles()[0]!)
    expect(container.querySelector('.record-panel-basis')).toBeNull()
  })

  it('says how often it was beaten under its history', () => {
    mount([CLIMB, { of: 'day', record: dayRecord('floors', [{ localDate: '2026-01-08', value: 21 }]) }])
    press(tiles()[0]!)
    expect(said(container.querySelector('.record-panel .dash-caption')))
      .toBe('your best so far, a step up each time you beat it · Beaten 2 times since September 2025')
    press(tiles()[1]!)
    expect(said(container.querySelector('.record-panel .dash-caption'))).toBe('not beaten yet')
  })

  it('marks a new record in words, not by colour alone', () => {
    mount([STEPS, CLIMB])
    expect(said(tiles()[1]!.querySelector('.record-tile-name'))).toBe('Most climbNew')
    expect(tiles()[1]!.getAttribute('aria-label')!.replace(/\u00a0/g, ' ')).toBe('Most climb, running: 309 m, Aug 25, 2026, New')
    expect(tiles()[0]!.getAttribute('aria-label')!.replace(/\u00a0/g, ' ')).toBe('Steps, best day: 10,050 steps, Sep 1, 2026')
  })

  it('shows a workout record from its name to what it beat, and a day with its days last', () => {
    mount([STEPS, CLIMB])
    const parts = (tile: Element) => [...tile.children].map((child) => (child.tagName === 'svg' ? child.getAttribute('class') : said(child)))
    expect(parts(tiles()[1]!)).toEqual(['Most climbNew', '309 m', 'Trail run', 'mini-steps', 'Aug 25, 2026', '230 m more than in Oct 2025'])
    expect(parts(tiles()[0]!)).toEqual(['Steps', '10,050 steps', 'Sep 1, 2026', '50 steps more than in Aug', 'day-bars'])
  })
})
