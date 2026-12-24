// @vitest-environment happy-dom
//
// The panels of the Nutrition page around the real hooks and a stubbed server, in a small stand-in
// for the page: it owns the corrections and the open day, as the page does.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { useState } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { dayMetricTarget, sampleTarget, sessionTarget } from '@haelan/core/target-key'
import type { AnnotateTarget } from '../src/components/AnnotatePanel.js'
import { ALL_SOURCES } from '../src/controls/source.js'
import type { FoodLogRow, NutritionDayData, NutritionPeriodData } from '../src/data/periodTypes.js'
import { useAnnotations } from '../src/data/useAnnotations.js'
import { useNutritionPeriod } from '../src/data/usePeriodRead.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DayPanel } from '../src/pages/nutrition/DayPanel.js'
import type { Intake } from '../src/pages/nutrition/DayPanel.js'
import { WeekPanel } from '../src/pages/nutrition/WeekPanel.js'
import { useDayCorrections } from '../src/pages/nutrition/useDayCorrections.js'
import { NUTRITION_DAY, NUTRITION_MONTH, NUTRITION_QUARTER } from './fixtures/nutritionPeriod.js'
import { flush, pumpUntil } from './flush.js'
import { PERSON, withQuery } from './sleepPageStub.js'

const LOGGED = '2026-12-22'
const TODAY = '2026-12-23'
const PARTLY = '2026-12-20'
const CONFIRMED = '2026-12-14'
const EXCLUDED = '2026-12-11'
const RANGE = { from: '2026-12-01', to: '2026-12-31' }
const NB = '\u00a0'

let container: HTMLDivElement
let root: Root
let restore: () => void = () => {}
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  restore()
  restore = () => {}
  container.remove()
})

const seen = (text: string | null | undefined) => text?.replaceAll(NB, ' ')
const texts = (selector: string) => [...container.querySelectorAll(selector)].map((node) => seen(node.textContent))
const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent === text)
const click = (target: HTMLElement | null | undefined) => act(() => { target!.click() })
const panel = () => container.querySelector('[role="dialog"]')
const actions = () => texts('.point-panel-actions > *')
const isBusy = (target: HTMLButtonElement | undefined) => target!.getAttribute('aria-disabled') === 'true'
/** What the page was asked to open the dialog on. */
const annotated = () => JSON.parse(container.querySelector('output')!.textContent || 'null') as unknown
/** Each line of the panel, its cells apart. */
const lines = (selector = '.day-foods-line') =>
  [...container.querySelectorAll(selector)].map((line) => [...line.children].map((cell) => seen(cell.textContent)))

/** The month with one day's row changed. */
const monthWith = (localDate: string, change: Partial<FoodLogRow>): NutritionPeriodData =>
  ({ ...NUTRITION_MONTH, log: NUTRITION_MONTH.log.map((row) => (row.localDate === localDate ? { ...row, ...change } : row)) })
/** A food its sender gave no name to be kept apart by, unless it is given an id. */
const food = (name: string | null, kcal: number | null, id: string | null = null) => ({ id, name, kcal, excludedBy: null })
const dayOf = (change: Partial<NutritionDayData>): NutritionDayData => ({ ...NUTRITION_DAY, ...change })

interface Call { method: string, url: string, body: unknown }
interface Stub {
  period?: () => NutritionPeriodData | Promise<NutritionPeriodData | number> | number
  day?: () => NutritionDayData | Promise<NutritionDayData> | number
  overrides?: () => unknown[] | Promise<unknown[]> | number
  write?: (call: Call) => [number, unknown] | Promise<[number, unknown]>
}

function Page({ date, of }: { date: string, of: Intake }) {
  const period = useNutritionPeriod({ range: 'month', anchor: '2026-12-15', source: ALL_SOURCES }).data
  const overrides = useAnnotations(RANGE).overrides.data?.items
  const corrections = useDayCorrections()
  const [open, setOpen] = useState(true)
  const [annotating, setAnnotating] = useState<AnnotateTarget | null>(null)
  if (period === undefined) return null
  return (
    <>
      <button type="button" onClick={() => { corrections.forgetFailures(); setOpen(true) }}>open</button>
      <output>{annotating === null ? '' : JSON.stringify(annotating)}</output>
      {open && (
        <DayPanel key={date} localDate={date} row={period.log.find((row) => row.localDate === date)} of={of} source={ALL_SOURCES}
          overrides={overrides} corrections={corrections} onAnnotate={setAnnotating} onClose={() => setOpen(false)} />
      )}
    </>
  )
}

async function open(date: string, stub: Stub = {}, { of = 'calories' as Intake, lng = 'en', settled = true } = {}) {
  const calls: Call[] = []
  const original = globalThis.fetch
  restore = () => { globalThis.fetch = original }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const call = { method: init?.method ?? 'GET', url, body: init?.body === undefined ? null : JSON.parse(String(init.body)) as unknown }
    calls.push(call)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (call.method !== 'GET') {
      const [status, body] = await (stub.write?.(call) ?? [500, { error: 'refused' }] as [number, unknown])
      return json(body, status)
    }
    if (url.includes('/api/auth/me')) return json(PERSON)
    if (url.includes('/nutrition/period')) {
      const period = await (stub.period?.() ?? NUTRITION_MONTH)
      return typeof period === 'number' ? json({ error: 'internal' }, period) : json(period)
    }
    if (url.includes('/nutrition/day/')) {
      const day = await (stub.day?.() ?? NUTRITION_DAY)
      return typeof day === 'number' ? json({ error: 'internal' }, day) : json(day)
    }
    if (url.includes('/overrides')) {
      const items = await (stub.overrides?.() ?? [])
      return typeof items === 'number' ? json({ error: 'internal' }, items) : json({ items })
    }
    return json({ items: [] })
  }) as typeof fetch
  const { client, tree } = withQuery(<Page date={date} of={of} />)
  act(() => { root.render(<I18nProvider lng={lng}>{tree}</I18nProvider>) })
  const settle = () => flush(client, () => container.innerHTML)
  if (settled) await settle()
  else await pumpUntil(() => panel() !== null, 'the panel')
  const asked = (part: string) => calls.filter(({ method, url }) => method === 'GET' && url.includes(part)).length
  return { client, calls, settle, asked, writes: () => calls.filter(({ method }) => method !== 'GET') }
}

const RESULT = { affected: { from: PARTLY, to: PARTLY }, applied: true }

/** A server on which the partly logged day can be marked complete and undone, with a new id every time. */
function correctable() {
  let id: string | null = null
  let count = 0
  const gate: { wait: Promise<void> | null } = { wait: null }
  const stub: Stub = {
    period: async () => {
      const answer = monthWith(PARTLY, id === null ? {} : { state: 'confirmed', overrideId: id })
      if (gate.wait !== null) await gate.wait
      return answer
    },
    write: ({ method }) => {
      if (method === 'POST') { count += 1; id = `new-${count}` } else id = null
      return [200, { id: id ?? 'gone', ...RESULT }]
    },
  }
  return { stub, gate }
}

function held() {
  let release: () => void = () => {}
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

describe('what a day was made of', () => {
  it('lists the foods by meal with their calories, then the drinks', async () => {
    await open(LOGGED)
    expect(texts('.point-panel-title')).toEqual(['Tuesday, December 22'])
    expect(texts('.point-panel-row > *')).toEqual(['Calories eaten', 'about 2,270 kcal'])
    expect(lines()).toEqual([
      ['Breakfast', '470 kcal'], ['Porridge', '470 kcal'], ['Lunch', '610 kcal'], ['Bread and cheese', '610 kcal'],
      ['Dinner', '896 kcal'], ['Pasta', '896 kcal'], ['Snacks', '291 kcal'], ['Apple', '291 kcal'], ['Drinks', '1.9 L'],
      ['07:40', '250 ml'], ['10:15', '500 ml'], ['13:05', '330 ml'], ['16:20', '420 ml'], ['19:10', '400 ml'],
    ])
    expect(container.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('What you ate and drank')
    expect(container.querySelector('.point-panel-subtitle')).toBeNull()
  })

  it('says the same in Dutch', async () => {
    await open(LOGGED, {}, { lng: 'nl' })
    expect(texts('.point-panel-row > *')).toEqual(['Gegeten calorieën', 'ongeveer 2.270 kcal'])
    expect(texts('.day-foods-meal > :first-child')).toEqual(['Ontbijt', 'Lunch', 'Avondeten', 'Tussendoortjes', 'Drinken'])
    expect(lines().slice(8, 10)).toEqual([['Drinken', '1,9 L'], ['07:40', '250 ml']])
    expect(container.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Wat je at en dronk')
    expect(actions()).toEqual(['Bekijk dag', 'Dag uitsluiten of een notitie toevoegen'])
  })

  it.each([['en', 'Food without a name', 'No meal given'], ['nl', 'Eten zonder naam', 'Zonder maaltijd']])(
    'says so when an entry has no name or no meal (%s)', async (lng, unnamed, noMeal) => {
      await open(LOGGED, { day: () => dayOf({ meals: [{ meal: null, kcal: 120, foods: [food(null, 120)] }], drinksMilliliters: null, drinks: [] }) }, { lng })
      expect(lines()).toEqual([[noMeal, '120 kcal'], [unnamed, '120 kcal']])
    })

  it('keeps a name with quotes, an emoji and 200 characters whole, as plain text beside its calories', async () => {
    const name = `"Oma's" <b>soep</b> 🍲 ${'lang '.repeat(40)}`.slice(0, 200)
    await open(LOGGED, { day: () => dayOf({ meals: [{ meal: 'lunch', kcal: 300, foods: [food(name, 300)] }] }) })
    const cell = container.querySelector('.day-foods li .day-foods-name')!
    expect(cell.textContent).toBe(name)
    expect(cell.getAttribute('title')).toBe(name)
    expect(cell.children).toHaveLength(0)
    expect(cell.nextElementSibling?.textContent).toBe(`300${NB}kcal`)
    // A right-to-left name is cut at its own end, not at its beginning.
    expect(cell.getAttribute('dir')).toBe('auto')
  })

  it('prints a food of 0 kcal as 0, and no number for one without calories', async () => {
    await open(LOGGED, { day: () => dayOf({
      meals: [{ meal: 'snacks', kcal: 0, foods: [food('Tea', 0), food('Gum', null)] }, { meal: null, kcal: null, foods: [food('Mint', null)] }],
    }) })
    expect(lines().slice(0, 5)).toEqual([['Snacks', '0 kcal'], ['Tea', '0 kcal'], ['Gum'], ['No meal given'], ['Mint']])
  })

  it.each([['en', 'about 940 kcal', 'so far'], ['nl', 'ongeveer 940 kcal', 'tot nu toe']])('shows today as "so far" (%s)', async (lng, total, soFar) => {
    await open(TODAY, {}, { lng })
    expect(texts('.point-panel-row > dd')).toEqual([total, soFar])
    expect(container.querySelector('.point-panel-verdict')?.className).toBe('point-panel-verdict')
  })

  it('shows the total while the foods load, and says so when they cannot be loaded', async () => {
    const { wait, release } = held()
    let fails = true
    const { settle } = await open(LOGGED, { day: async () => { await wait; return fails ? 500 as never : NUTRITION_DAY } }, { settled: false })
    expect(texts('.point-panel-value')).toEqual(['about 2,270 kcal'])
    expect(panel()!.textContent).toContain('Loading')
    release()
    await settle()
    expect(texts('.point-panel-value')).toEqual(['about 2,270 kcal'])
    expect(panel()!.textContent).toContain('This did not load.')
    fails = false
    click(button('Try again'))
    await settle()
    expect(lines()).toHaveLength(14)
  })

  it('keeps "View day" and "Exclude the day or add a note"', async () => {
    await open(LOGGED)
    expect(actions()).toEqual(['View day', 'Exclude the day or add a note'])
    expect(container.querySelector('.point-panel-actions a')?.getAttribute('href')).toBe('/?day=2026-12-22')
    click(button('Exclude the day or add a note'))
    expect(annotated()).toEqual({ scope: 'day_metric', localDate: LOGGED, metric: 'nutrition', replaces: null })
  })

  it('takes the note to the drinks when opened from their chart', async () => {
    await open(PARTLY, {}, { of: 'drinks' })
    expect(actions()).toEqual(['View day', 'This day was complete', 'Exclude the day or add a note'])
    click(button('Exclude the day or add a note'))
    expect(annotated()).toEqual({ scope: 'day_metric', localDate: PARTLY, metric: 'hydration' })
  })

  it('shows a day with drinks alone', async () => {
    await open('2026-12-06', { day: () => dayOf({ localDate: '2026-12-06', state: null, kcal: null, meals: [] }) }, { of: 'drinks' })
    expect(container.querySelector('.point-panel-rows')).toBeNull()
    expect(lines()[0]).toEqual(['Drinks', '1.9 L'])
    expect(lines()).toHaveLength(6)
  })
})

describe('putting a day right', () => {
  it.each([['en', 'This day was complete'], ['nl', 'Deze dag was compleet']])('offers "This day was complete" on a partly logged day only (%s)', async (lng, text) => {
    await open(PARTLY, {}, { lng })
    expect(button(text)).toBeDefined()
    for (const date of [LOGGED, TODAY, CONFIRMED, EXCLUDED]) {
      act(() => { root.unmount() })
      restore()
      root = createRoot(container)
      await open(date, {}, { lng })
      expect(panel(), date).not.toBeNull()
      expect(button(text), date).toBeUndefined()
    }
  })

  it.each([
    ['en', 'This day was complete', 'Undo', 'Marked as complete on the Nutrition page'],
    ['nl', 'Deze dag was compleet', 'Ongedaan maken', 'Als compleet gemarkeerd op de pagina Voeding'],
  ])('confirms, asks the period again and offers "Undo" (%s)', async (lng, complete, undo, reason) => {
    const { settle, asked, writes } = await open(PARTLY, correctable().stub, { lng })
    const before = asked('/nutrition/period')
    button(complete)!.focus()
    click(button(complete))
    await settle()
    expect(writes()).toEqual([{ method: 'POST', url: '/api/v1/p/p1/overrides',
      body: { scope: 'day_metric', targetKey: dayMetricTarget({ localDate: PARTLY, metric: 'nutrition' }), action: 'confirm', reason, replaces: null } }])
    expect(asked('/nutrition/period')).toBe(before + 1)
    expect(panel()).not.toBeNull()
    expect(button(complete)).toBeUndefined()
    expect(document.activeElement).toBe(button(undo))
  })

  it('undoes right after confirming with the id of the fresh read, and can start over', async () => {
    const { settle, writes } = await open(PARTLY, correctable().stub)
    for (const id of ['new-1', 'new-2']) {
      click(button('This day was complete'))
      await settle()
      click(button('Undo'))
      await settle()
      expect(writes().at(-1)).toMatchObject({ method: 'DELETE', url: `/api/v1/p/p1/overrides/${id}` })
    }
    expect(button('This day was complete')).toBeDefined()
    expect(container.querySelector('[role="status"]')).toBeNull()
  })

  it('takes no press while the period is asked again, and keeps the focus', async () => {
    const { stub, gate } = correctable()
    const { settle, writes, asked } = await open(PARTLY, stub)
    const { wait, release } = held()
    gate.wait = wait
    const before = asked('/nutrition/period')
    button('This day was complete')!.focus()
    click(button('This day was complete'))
    await pumpUntil(() => asked('/nutrition/period') > before, 'the period to be asked again')
    const pressed = document.activeElement as HTMLButtonElement
    expect(pressed.textContent).toBe('Saving')
    expect(isBusy(pressed)).toBe(true)
    click(pressed)
    release()
    await settle()
    expect(writes()).toHaveLength(1)
    expect(document.activeElement).toBe(button('Undo'))
    expect(isBusy(button('Undo'))).toBe(false)
  })

  it('sends one request for two fast presses, to confirm and to undo', async () => {
    const { settle, writes } = await open(PARTLY, correctable().stub)
    act(() => { const target = button('This day was complete')!; target.click(); target.click() })
    await settle()
    expect(writes()).toHaveLength(1)
    act(() => { const target = button('Undo')!; target.click(); target.click() })
    await settle()
    expect(writes()).toHaveLength(2)
  })

  it('keeps the focus in the panel when nothing is left to press', async () => {
    let undone = false
    const { settle } = await open(CONFIRMED, {
      period: () => (undone ? monthWith(CONFIRMED, { state: 'logged', overrideId: null }) : NUTRITION_MONTH),
      write: () => { undone = true; return [200, { id: 'confirmed-1', ...RESULT }] },
    })
    button('Undo')!.focus()
    click(button('Undo'))
    await settle()
    expect(actions()).toEqual(['View day', 'Exclude the day or add a note'])
    expect(document.activeElement).toBe(container.querySelector('.point-panel-close'))
  })

  it.each([
    ['en', PARTLY, 'This day was complete', 'That did not save. Try again.'], ['nl', PARTLY, 'Deze dag was compleet', 'Dat is niet opgeslagen. Probeer het opnieuw.'],
    ['en', CONFIRMED, 'Undo', 'That did not save. Try again.'], ['en', EXCLUDED, 'Put back', 'That did not save. Try again.'],
  ])('keeps the panel open with a message when saving fails (%s, %s)', async (lng, date, text, message) => {
    const { settle, writes } = await open(date, {}, { lng })
    click(button(text))
    await settle()
    expect(texts('[role="alert"]')).toEqual([message])
    expect(isBusy(button(text))).toBe(false)
    click(button(text))
    await settle()
    expect(writes()).toHaveLength(2)
    // The message is about that attempt, so a panel opened again starts without it.
    click(container.querySelector<HTMLElement>('.point-panel-close'))
    click(button('open'))
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(button(text)).toBeDefined()
  })

  it.each([
    ['en', PARTLY, 'This day was complete', 'Saved. The numbers behind it have not caught up yet.'],
    ['nl', PARTLY, 'Deze dag was compleet', 'Opgeslagen. De cijfers erachter zijn nog niet bijgewerkt.'],
    ['en', CONFIRMED, 'Undo', 'Saved. The numbers behind it have not caught up yet.'],
    ['en', EXCLUDED, 'Put back', 'Saved. The numbers behind it have not caught up yet.'],
  ])('says so when it is saved but not applied yet, and does not offer it again (%s, %s)', async (lng, date, text, message) => {
    const { settle } = await open(date, { write: () => [200, { id: 'x', ...RESULT, applied: false }] }, { lng })
    button(text)!.focus()
    click(button(text))
    await settle()
    expect(texts('[role="status"]')).toEqual([message])
    expect(button(text)).toBeUndefined()
    expect(document.activeElement).toBe(container.querySelector('.point-panel-close'))
    click(container.querySelector<HTMLElement>('.point-panel-close'))
    click(button('open'))
    expect(texts('[role="status"]')).toEqual([message])
    expect(button(text)).toBeUndefined()
  })

  it.each([
    ['en', 'The food of this day is excluded, so the averages leave it out.', 'Put back'],
    ['nl', 'Het eten van deze dag is uitgesloten en telt niet mee in de gemiddelden.', 'Terugzetten'],
  ])('puts an excluded day back (%s)', async (lng, subtitle, putBack) => {
    const { settle, asked, writes } = await open(EXCLUDED, { write: () => [200, { id: 'excluded-1', ...RESULT }] }, { lng })
    expect(texts('.point-panel-subtitle')).toEqual([subtitle])
    expect(container.querySelector('.point-panel-rows')).toBeNull()
    expect(lines()).toHaveLength(14)
    expect(actions().slice(1)).toEqual([putBack])
    const before = asked('/nutrition/period')
    click(button(putBack))
    await settle()
    expect(writes().map(({ method, url }) => [method, url])).toEqual([['DELETE', '/api/v1/p/p1/overrides/excluded-1']])
    expect(asked('/nutrition/period')).toBe(before + 1)
    expect(panel()).toBeNull()
  })

  const stored = (localDate: string, metric: string, action: string, id: string) =>
    ({ id, scope: 'day_metric', targetKey: dayMetricTarget({ localDate, metric }), action, correctedValue: null, reason: 'a feast' })
  const WAITING = 'Saved. The numbers behind it have not caught up yet.'

  it.each([
    ['an exclusion on a partly logged day', PARTLY, stored(PARTLY, 'nutrition', 'exclude', 'fresh'), ['View day']],
    ['an exclusion on a confirmed day', CONFIRMED, stored(CONFIRMED, 'nutrition', 'exclude', 'fresh'), ['View day']],
    ['a confirmation on a partly logged day', PARTLY, stored(PARTLY, 'nutrition', 'confirm', 'fresh'), ['View day', 'Exclude the day or add a note']],
  ])('replaces nothing that is stored but not in the period yet: %s', async (_, date, override, offered) => {
    await open(date, { overrides: () => [override] })
    expect(actions()).toEqual(offered)
    expect(texts('[role="status"]')).toEqual([WAITING])
  })

  const CONFLICT: [number, unknown] = [409, { error: { kind: 'conflict', code: 'override_changed', message: 'changed' } }]

  /** A partly logged day on which another device stored something after this page read it. */
  function changedElsewhere(action: 'exclude' | 'confirm', state: FoodLogRow['state'], isBehind = false) {
    let known = false
    return {
      period: () => (known && !isBehind ? monthWith(PARTLY, { state, overrideId: 'theirs' }) : NUTRITION_MONTH),
      overrides: () => (known ? [stored(PARTLY, 'nutrition', action, 'theirs')] : []),
      write: ({ method }: Call): [number, unknown] => { known = true; return method === 'POST' ? CONFLICT : [200, { id: 'theirs', ...RESULT, applied: false }] },
    }
  }
  const CHANGED = 'That did not save: it was already changed, here or on another device.'

  it.each([
    ['en', 'This day was complete', 'Put back', 'The food of this day is excluded, so the averages leave it out.', CHANGED],
    ['nl', 'Deze dag was compleet', 'Terugzetten', 'Het eten van deze dag is uitgesloten en telt niet mee in de gemiddelden.',
      'Dat is niet opgeslagen: het was al gewijzigd, hier of op een ander apparaat.'],
  ])('shows an exclusion made elsewhere instead of replacing it, says so, and sends nothing again (%s)', async (lng, complete, putBack, subtitle, message) => {
    const { settle, writes, asked } = await open(PARTLY, changedElsewhere('exclude', 'excluded'), { lng })
    const before = [asked('/nutrition/period'), asked('/overrides')]
    click(button(complete))
    await settle()
    expect(writes()).toHaveLength(1)
    expect([asked('/nutrition/period'), asked('/overrides')]).toEqual(before.map((count) => count + 1))
    expect(texts('.point-panel-subtitle')).toEqual([subtitle])
    expect(texts('[role="alert"]')).toEqual([message])
    expect(actions().slice(1)).toEqual([putBack])
    // The line is about that attempt, so a panel opened again starts without it.
    click(container.querySelector<HTMLElement>('.point-panel-close'))
    click(button('open'))
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(texts('.point-panel-subtitle')).toEqual([subtitle])
  })

  it('drops that line once the reader puts the day back', async () => {
    const { settle } = await open(PARTLY, changedElsewhere('exclude', 'excluded'))
    click(button('This day was complete'))
    await settle()
    click(button('Put back'))
    await settle()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(texts('[role="status"]')).toEqual([WAITING])
  })

  it('shows a confirmation made elsewhere, with its Undo', async () => {
    const { settle } = await open(PARTLY, changedElsewhere('confirm', 'confirmed'))
    click(button('This day was complete'))
    await settle()
    expect(actions().slice(1)).toEqual(['Undo', 'Exclude the day or add a note'])
    expect(texts('[role="alert"]')).toEqual([CHANGED])
  })

  it('does not offer it again while the period does not show what is stored yet', async () => {
    const { settle } = await open(PARTLY, changedElsewhere('exclude', 'excluded', true))
    click(button('This day was complete'))
    await settle()
    expect(actions()).toEqual(['View day'])
    expect(texts('[role="alert"]')).toEqual([CHANGED])
  })

  it('offers no confirmation while the overrides are not known, and takes no press while they are read again', async () => {
    const { wait, release } = held()
    let answer: () => Promise<unknown[]> = async () => { await wait; return [] }
    const { client, settle, writes, asked } = await open(PARTLY, { ...correctable().stub, overrides: () => answer() }, { settled: false })
    expect(button('This day was complete')).toBeUndefined()
    release()
    await settle()
    expect(isBusy(button('This day was complete'))).toBe(false)
    const again = held()
    answer = async () => { await again.wait; return [stored(PARTLY, 'nutrition', 'exclude', 'fresh')] }
    const before = asked('/overrides')
    act(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === 'overrides' }) })
    await pumpUntil(() => asked('/overrides') > before, 'the overrides to be asked again')
    // Nothing is being saved, so it does not say so.
    expect(isBusy(button('This day was complete'))).toBe(true)
    click(button('This day was complete'))
    again.release()
    await settle()
    expect(writes()).toEqual([])
    expect(texts('[role="status"]')).toEqual([WAITING])
  })

  it('offers no confirmation when the overrides cannot be read', async () => {
    await open(PARTLY, { overrides: () => 500 })
    expect(actions()).toEqual(['View day', 'Add a note or an event'])
  })

  it.each([
    ['en', 'Exclude the day or add a note', 'Add a note or an event'], ['nl', 'Dag uitsluiten of een notitie toevoegen', 'Notitie of gebeurtenis toevoegen'],
  ])('offers a note and an event alone when the overrides cannot be read, since an exclusion could replace one unseen (%s)', async (lng, whole, less) => {
    await open(LOGGED, { overrides: () => 500 }, { lng })
    expect(button(whole)).toBeUndefined()
    click(button(less))
    expect(annotated()).toEqual({ scope: 'day', localDate: LOGGED })
  })

  it('tells the dialog which confirmation an exclusion takes the place of', async () => {
    await open(CONFIRMED, { overrides: () => [{ ...stored(CONFIRMED, 'nutrition', 'confirm', 'confirmed-1'),
      targetKey: `{ "metric": "nutrition", "localDate": "${CONFIRMED}" }` }] })
    click(button('Exclude the day or add a note'))
    expect(annotated()).toEqual({ scope: 'day_metric', localDate: CONFIRMED, metric: 'nutrition', replaces: 'confirmed-1' })
  })

  it('holds the dialog back until its own confirmation is saved and read', async () => {
    let id: string | null = null
    const { wait, release } = held()
    const { settle } = await open(PARTLY, {
      period: () => monthWith(PARTLY, id === null ? {} : { state: 'confirmed', overrideId: id }),
      overrides: () => (id === null ? [] : [stored(PARTLY, 'nutrition', 'confirm', id)]),
      write: async () => { await wait; id = 'own-1'; return [200, { id, ...RESULT }] },
    })
    click(button('This day was complete'))
    expect(isBusy(button('Exclude the day or add a note'))).toBe(true)
    click(button('Exclude the day or add a note'))
    expect(annotated()).toBeNull()
    release()
    await settle()
    click(button('Exclude the day or add a note'))
    expect(annotated()).toMatchObject({ replaces: 'own-1' })
  })

  it('says nothing of a stored correction on a day without foods', async () => {
    await open('2026-12-06', {
      day: () => dayOf({ localDate: '2026-12-06', state: null, kcal: null, meals: [] }), overrides: () => [stored('2026-12-06', 'nutrition', 'exclude', 'old')],
    }, { of: 'drinks' })
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(actions()).toEqual(['View day', 'Exclude the day or add a note'])
  })

  it('does not wait for an override it removed itself when the overrides cannot be read again', async () => {
    let undone = false
    const { settle } = await open(CONFIRMED, {
      period: () => (undone ? monthWith(CONFIRMED, { state: 'partly', overrideId: null }) : NUTRITION_MONTH),
      overrides: () => (undone ? 500 : [stored(CONFIRMED, 'nutrition', 'confirm', 'confirmed-1')]),
      write: () => { undone = true; return [200, { id: 'confirmed-1', ...RESULT }] },
    })
    click(button('Undo'))
    await settle()
    expect(texts('.point-panel-subtitle')).toEqual(['The food of this day looks partly logged, so the averages leave it out.'])
    expect(container.querySelector('[role="status"]')).toBeNull()
  })

  it('offers no confirmation on an old list of overrides', async () => {
    let fails = false
    const { client, settle } = await open(PARTLY, { overrides: () => (fails ? 500 : []) })
    const again = async () => {
      act(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === 'overrides' }) })
      await settle()
    }
    fails = true
    await again()
    expect(actions()).toEqual(['View day', 'Add a note or an event'])
    fails = false
    await again()
    expect(button('This day was complete')).toBeDefined()
  })

  it.each([
    ['confirming', PARTLY, 'This day was complete'], ['undoing', CONFIRMED, 'Undo'],
  ])('stays with "saved" when the period cannot be read again after %s', async (_, date, text) => {
    let written = false
    const { client, settle, writes } = await open(date, {
      period: () => (written ? 500 : NUTRITION_MONTH), write: () => { written = true; return [200, { id: 'x', ...RESULT }] },
    })
    click(button(text))
    await settle()
    expect(button(text)).toBeUndefined()
    expect(texts('[role="status"]')).toEqual([WAITING])
    // A later read that fails as well is no new attempt to save.
    act(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === 'nutrition-period' }) })
    expect(button('Saving')).toBeUndefined()
    await settle()
    expect(texts('[role="status"]')).toEqual([WAITING])
    expect(writes()).toHaveLength(1)
  })

  it.each([
    ['en', ['View day', 'Put the food back', 'Put the drinks back']], ['nl', ['Bekijk dag', 'Eten terugzetten', 'Drinken terugzetten']],
  ])('says which of the two is put back when both are excluded (%s)', async (lng, offered) => {
    await open(EXCLUDED, {
      day: () => dayOf({ drinksMilliliters: null }), overrides: () => [stored(EXCLUDED, 'hydration', 'exclude', 'drinks-1')],
    }, { of: 'drinks', lng })
    expect(actions()).toEqual(offered)
  })

  it('does not say the drinks are being saved while the period is only read again', async () => {
    const gate: { wait: Promise<void> | null } = { wait: null }
    const { client, settle, writes, asked } = await open(LOGGED, {
      period: async () => { await gate.wait; return NUTRITION_MONTH }, overrides: () => [stored(LOGGED, 'hydration', 'exclude', 'drinks-1')],
    }, { of: 'drinks' })
    const { wait, release } = held()
    gate.wait = wait
    const before = asked('/nutrition/period')
    act(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === 'nutrition-period' }) })
    await pumpUntil(() => asked('/nutrition/period') > before, 'the period to be asked again')
    expect(isBusy(button('Put the drinks back'))).toBe(true)
    click(button('Put the drinks back'))
    release()
    await settle()
    expect(writes()).toEqual([])
    expect(isBusy(button('Put the drinks back'))).toBe(false)
  })

  const DRINKS_OUT = { id: 'drinks-1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOGGED, metric: 'hydration' }), action: 'exclude', correctedValue: null, reason: 'spilled' }

  it.each([['en', ['Drinks', 'excluded']], ['nl', ['Drinken', 'uitgesloten']]])('says the drinks are excluded (%s)', async (lng, row) => {
    await open(LOGGED, { day: () => dayOf({ drinksMilliliters: null }), overrides: () => [DRINKS_OUT] }, { lng })
    expect(lines()[8]).toEqual(row)
    // Listed, but not to be put back one by one; the foods can still be excluded.
    expect(entry('07:40')).toBeUndefined()
    expect(entry('Porridge')).toBeDefined()
    expect(actions()).toHaveLength(2)
  })

  it('puts excluded drinks back from their own chart', async () => {
    const { settle, writes } = await open(LOGGED, {
      day: () => dayOf({ drinksMilliliters: null }), overrides: () => [DRINKS_OUT], write: () => [200, { id: 'drinks-1', ...RESULT }],
    }, { of: 'drinks' })
    expect(actions()).toEqual(['View day', 'Put the drinks back'])
    click(button('Put the drinks back'))
    await settle()
    expect(writes()[0]).toMatchObject({ method: 'DELETE', url: '/api/v1/p/p1/overrides/drinks-1' })
    expect(panel()).toBeNull()
  })

  it('leaves out the drinks row without drinks or an exclusion', async () => {
    await open(LOGGED, { day: () => dayOf({ drinksMilliliters: null, drinks: [] }) })
    expect(texts('.day-foods-meal > :first-child')).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snacks'])
  })
})

/** A server on which one food and one drink can be left out and put back, with a new id every time. */
function leavable({ lagging = false } = {}) {
  const out = new Map<string, string>()
  const stored = new Map<string, string>()
  let count = 0
  const gate: { wait: Promise<void> | null } = { wait: null }
  const by = (key: string) => out.get(key) ?? null
  const stub: Stub = {
    day: async () => {
      const answer = dayOf({
        meals: NUTRITION_DAY.meals.map((meal) => ({ ...meal, foods: meal.foods.map((one) => ({ ...one, excludedBy: by(sessionTarget(one.id)) })) })),
        drinks: NUTRITION_DAY.drinks.map((one) => ({ ...one, excludedBy: by(sampleTarget({ source: one.sourceId, metric: 'hydration', utcMs: one.utcMs })) })),
      })
      if (gate.wait !== null) await gate.wait
      return answer
    },
    write: ({ method, url, body }) => {
      if (method === 'POST') {
        count += 1
        stored.set((body as { targetKey: string }).targetKey, `out-${count}`)
      } else for (const [key, id] of stored) if (url.endsWith(id)) stored.delete(key)
      if (!lagging) { out.clear(); for (const [key, id] of stored) out.set(key, id) }
      return [200, { id: `out-${count}`, affected: { from: LOGGED, to: LOGGED }, applied: !lagging }]
    },
  }
  return { stub, gate }
}
const entry = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('button.day-foods-line')].find((one) => one.textContent!.includes(name))
const HINT = '.day-foods-hint'

describe('one food or drink', () => {
  it.each([
    ['en', 'Tap a food or drink to exclude it', 'Exclude', 'Put back', 'excluded', 'Porridge, excluded on the Nutrition page'],
    ['nl', 'Tik op een onderdeel om het uit te sluiten', 'Uitsluiten', 'Terugzetten', 'uitgesloten', 'Porridge, uitgesloten op de pagina Voeding'],
  ])('is excluded in its place, stays listed and is put back (%s)', async (lng, hint, exclude, putBack, excluded, reason) => {
    const { settle, writes, asked } = await open(LOGGED, leavable().stub, { lng })
    expect(texts(HINT)).toEqual([hint])
    expect(button(exclude)).toBeUndefined()
    expect(entry('Porridge')!.getAttribute('aria-expanded')).toBe('false')
    click(entry('Porridge'))
    expect(entry('Porridge')!.getAttribute('aria-expanded')).toBe('true')
    const before = asked('/nutrition/period')
    button(exclude)!.focus()
    click(button(exclude))
    await settle()
    expect(writes()).toEqual([{ method: 'POST', url: '/api/v1/p/p1/overrides', body: { scope: 'session', targetKey: sessionTarget('food-1'), action: 'exclude', reason, replaces: null } }])
    expect(asked('/nutrition/period')).toBe(before + 1)
    expect(lines()[1]).toEqual(['Porridge', excluded])
    expect(container.querySelectorAll('.day-foods li.is-out')).toHaveLength(1)
    // The same button, now the way back, so the keyboard stays where it was.
    expect(document.activeElement).toBe(button(putBack))
    click(button(putBack))
    await settle()
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', url: '/api/v1/p/p1/overrides/out-1' })
    expect(lines()[1]).toEqual(['Porridge', '470 kcal'])
    expect(panel()).not.toBeNull()
    expect(document.activeElement).toBe(button(exclude))
  })

  it.each([['en', '330 ml', '1.9 L', '13:05, 330 ml, excluded on the Nutrition page'], ['nl', '330 ml', '1,9 L', '13:05, 330 ml, uitgesloten op de pagina Voeding']])(
    'lists the drinks with their time in the panel of the drinks, in place of the foods (%s)', async (lng, amount, total, reason) => {
      const { settle, writes } = await open(LOGGED, leavable().stub, { of: 'drinks', lng })
      expect(container.querySelector('.point-panel-rows')).toBeNull()
      expect(lines()).toEqual([[lng === 'en' ? 'Drinks' : 'Drinken', total],
        ['07:40', '250 ml'], ['10:15', '500 ml'], ['13:05', amount], ['16:20', '420 ml'], ['19:10', '400 ml']])
      click(entry('13:05'))
      click(button(lng === 'en' ? 'Exclude' : 'Uitsluiten'))
      await settle()
      expect(writes()).toEqual([{ method: 'POST', url: '/api/v1/p/p1/overrides', body: {
        scope: 'sample', action: 'exclude', reason, replaces: null,
        targetKey: sampleTarget({ source: 'watch', metric: 'hydration', utcMs: Date.parse('2026-12-22T12:05:00Z') }),
      } }])
      expect(lines()[3]).toEqual(['13:05', lng === 'en' ? 'excluded' : 'uitgesloten'])
    })

  it('excludes a drink of today from the panel of the food log, which has no bar in the chart of the drinks', async () => {
    const { settle, writes } = await open(TODAY, leavable().stub)
    click(entry('13:05'))
    click(button('Exclude'))
    await settle()
    expect(writes()[0]!.body).toMatchObject({ scope: 'sample', action: 'exclude', reason: '13:05, 330 ml, excluded on the Nutrition page' })
    expect(lines()[11]).toEqual(['13:05', 'excluded'])
  })

  it('says that an entry was already excluded elsewhere, shows that, and can put it back', async () => {
    let elsewhere: string | null = null
    const { settle } = await open(LOGGED, {
      day: () => dayOf({ meals: NUTRITION_DAY.meals.map((meal) => ({ ...meal,
        foods: meal.foods.map((one) => (one.id === 'food-1' ? { ...one, excludedBy: elsewhere } : one)) })) }),
      write: ({ method }) => {
        if (method === 'DELETE') { elsewhere = null; return [200, { id: 'other-1', ...RESULT }] }
        elsewhere = 'other-1'
        return [409, { error: { kind: 'conflict', code: 'override_changed', message: 'changed' } }]
      },
    })
    click(entry('Porridge'))
    click(button('Exclude'))
    await settle()
    expect(lines()[1]).toEqual(['Porridge', 'excluded'])
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save: it was already changed, here or on another device.')
    click(button('Put back'))
    await settle()
    expect(lines()[1]).toEqual(['Porridge', '470 kcal'])
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('opens one at a time, and closes with a second press', async () => {
    await open(LOGGED)
    click(entry('Porridge'))
    click(entry('Pasta'))
    expect(container.querySelectorAll('[aria-expanded="true"]')).toHaveLength(1)
    click(entry('Pasta'))
    expect(button('Exclude')).toBeUndefined()
  })

  it('has no button for a food its sender did not name, nor a hint when that is all there is', async () => {
    await open(LOGGED, { day: () => dayOf({ meals: [{ meal: 'lunch', kcal: 120, foods: [food('Soup', 120)] }], drinksMilliliters: null, drinks: [] }) })
    expect(lines()[1]).toEqual(['Soup', '120 kcal'])
    expect(entry('Soup')).toBeUndefined()
    expect(texts(HINT)).toEqual([])
  })

  it('has no buttons on a day that is excluded as a whole', async () => {
    await open(EXCLUDED)
    expect(container.querySelector('button.day-foods-line')).toBeNull()
    expect(texts(HINT)).toEqual([])
    act(() => { root.unmount() })
    restore()
    root = createRoot(container)
    await open(LOGGED, { day: () => dayOf({ drinksMilliliters: null }), overrides: () => [
      { id: 'drinks-1', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOGGED, metric: 'hydration' }), action: 'exclude', correctedValue: null, reason: 'spilled' },
    ] }, { of: 'drinks' })
    expect(lines()[0]).toEqual(['Drinks', 'excluded'])
    expect(container.querySelector('button.day-foods-line')).toBeNull()
  })

  it.each([['nothing', []], ['a mark that it was complete', [
    { id: 'whole', scope: 'day_metric', targetKey: dayMetricTarget({ localDate: LOGGED, metric: 'nutrition' }), action: 'confirm', correctedValue: null, reason: 'x' },
  ]]])('puts each food back when all were excluded one by one, not the day, on which stands %s', async (_, overrides) => {
    const out = NUTRITION_DAY.meals.map((meal) => ({ ...meal, kcal: null, foods: meal.foods.map((one) => ({ ...one, excludedBy: `out-${one.id}` })) }))
    await open(LOGGED, {
      period: () => monthWith(LOGGED, { kcal: null, entries: 0, state: 'excluded', overrideId: overrides[0]?.id ?? null }),
      day: () => dayOf({ state: 'excluded', kcal: null, meals: out, drinksMilliliters: null, drinks: [] }), overrides: () => overrides,
    })
    expect(texts('.point-panel-subtitle')).toEqual(['The food of this day is excluded, so the averages leave it out.'])
    expect(actions()).toEqual(['View day', 'Exclude the day or add a note'])
    expect(texts('[role="status"]')).toEqual([])
    click(entry('Porridge'))
    expect(button('Put back')).toBeDefined()
    // Nothing is left to exclude.
    expect(texts(HINT)).toEqual([])
  })

  it('says the drinks are excluded when each of them is', async () => {
    const drinks = NUTRITION_DAY.drinks.map((one, index) => ({ ...one, excludedBy: `out-${index}` }))
    await open(LOGGED, { day: () => dayOf({ drinksMilliliters: null, drinks }) })
    expect(lines()[8]).toEqual(['Drinks', 'excluded'])
    expect(lines()[9]).toEqual(['07:40', 'excluded'])
    click(entry('07:40'))
    expect(button('Put back')).toBeDefined()
  })

  it('says it when saving fails, and can be tried again', async () => {
    const { settle, writes } = await open(LOGGED)
    click(entry('Porridge'))
    click(button('Exclude'))
    await settle()
    expect(texts('[role="alert"]')).toEqual(['That did not save. Try again.'])
    expect(isBusy(button('Exclude'))).toBe(false)
    click(button('Exclude'))
    await settle()
    expect(writes()).toHaveLength(2)
  })

  it('says it when the figures lag behind, does not offer it again and keeps the focus on the food', async () => {
    const { settle } = await open(LOGGED, leavable({ lagging: true }).stub)
    click(entry('Porridge'))
    button('Exclude')!.focus()
    click(button('Exclude'))
    await settle()
    expect(texts('[role="status"]')).toEqual(['Saved. The numbers behind it have not caught up yet.'])
    expect(button('Exclude')).toBeUndefined()
    expect(document.activeElement).toBe(entry('Porridge'))
    click(container.querySelector<HTMLElement>('.point-panel-close'))
    click(button('open'))
    await settle()
    click(entry('Porridge'))
    expect(button('Exclude')).toBeUndefined()
  })

  it('takes no second press while it is saved and the day is read again', async () => {
    const { stub, gate } = leavable()
    const { settle, writes, asked } = await open(LOGGED, stub)
    const { wait, release } = held()
    gate.wait = wait
    click(entry('Porridge'))
    const before = asked('/nutrition/day/')
    act(() => { const target = button('Exclude')!; target.click(); target.click() })
    await pumpUntil(() => asked('/nutrition/day/') > before, 'the day to be asked again')
    expect(isBusy(button('Saving'))).toBe(true)
    click(button('Saving'))
    click(entry('Pasta'))
    expect(isBusy(button('Exclude'))).toBe(true)
    click(button('Exclude'))
    release()
    await settle()
    expect(writes()).toHaveLength(1)
    expect(isBusy(button('Exclude'))).toBe(false)
  })
})

describe("a week's panel", () => {
  const week = (of: Intake, lng = 'en', source = ALL_SOURCES) => act(() => {
    root.render(<I18nProvider lng={lng}>
      <WeekPanel week={NUTRITION_QUARTER[of]!.weeks![1]!} figure={NUTRITION_QUARTER[of]!.figure} of={of} controls={{ source, compareYear: true }} onClose={() => {}} />
    </I18nProvider>)
  })

  it("opens a week from a week's bar", () => {
    week('calories')
    expect(seen(container.querySelector('.point-panel-title')?.textContent)?.replace(/\s/g, ' ')).toBe('Oct 5 – 11, 2026')
    expect(texts('.point-panel-subtitle')).toEqual(['Average of 7 logged days'])
    expect(texts('.point-panel-row > *')).toEqual(['Calories eaten a day', '2,120 kcal'])
    expect(actions()).toEqual(['View week'])
    expect(container.querySelector('.point-panel-actions a')?.getAttribute('href')).toBe('/nutrition?range=week&on=2026-10-05&compare=year')
  })

  it.each([
    ['en', 'Average of 7 days with a drink logged', ['Drinks a day', '1.9 L'], 'View week'],
    ['nl', 'Gemiddelde van 7 dagen met een gelogd drankje', ['Drinken per dag', '1,9 L'], 'Bekijk week'],
  ])('says what the drinks of a week rest on (%s)', (lng, subtitle, row, open) => {
    week('drinks', lng, 'watch')
    expect(texts('.point-panel-subtitle')).toEqual([subtitle])
    expect(texts('.point-panel-row > *')).toEqual(row)
    expect(actions()).toEqual([open])
    expect(container.querySelector('.point-panel-actions a')?.getAttribute('href')).toBe('/nutrition?range=week&on=2026-10-05&source=watch&compare=year')
  })
})
