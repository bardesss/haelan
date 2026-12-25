// @vitest-environment happy-dom
// The second card: what it says about the last 28 days, and the way from its drawing into a day.
import { describe, it, expect, vi } from 'vitest'
import { addDays } from '../src/controls/range.js'
import { event, failure, instant } from './logbookServer.js'
import { LogbookPage, buttonIn, click, press } from './logbookPage.js'

const TODAY = '2026-09-23'
const FROM = '2026-08-27'
const ago = (days: number) => addDays(TODAY, -days)
const page = new LogbookPage(TODAY, {
  set: (now) => { vi.useFakeTimers({ toFake: ['Date'], now }) }, reset: () => { vi.useRealTimers() },
})

const card = () => page.card('The last 4 weeks') ?? page.card('De laatste 4 weken')!
const lead = () => card().querySelector('.logbook-lead')?.textContent
const rows = () => [...card().querySelectorAll('.logbook-row')].map((row) =>
  [row.querySelector('.logbook-row-name')?.textContent, row.querySelector('.logbook-row-count')?.textContent].join(': '))
const keys = () => [...card().querySelectorAll<HTMLButtonElement>('.chart-keys button')]
const key = (day: string) => keys()[keys().length - 1 - Math.round((Date.parse(TODAY) - Date.parse(day)) / 86_400_000)]!
const title = () => document.querySelector('dialog h2')?.textContent
const span = (kind: string, from: string, to: string) =>
  event(kind, from, '09:00', { endedAtMs: instant(to, '18:00'), endedAtOffsetMinutes: 120 })
/** A mood on each of the last `count` days, ending today. */
function moods(count: number, score = 4): void {
  for (let i = 0; i < count; i++) page.server.moods.set(ago(i), score)
}

describe('the sentences', () => {
  it.each([
    ['en', 'You felt Good most often, on 15 of 26 days. You logged 26 of 28 days, 28 in the 4 weeks before.'],
    ['nl', 'Je voelde je het vaakst Goed, op 15 van 26 dagen. Je logde op 26 van 28 dagen, in de 4 weken ervoor op 28.'],
  ])('says the mood, the days and the comparison (%s)', async (lng, text) => {
    for (let i = 0; i < 26; i++) page.server.moods.set(ago(i), i < 15 ? 4 : 2)
    for (let i = 28; i < 56; i++) page.server.moods.set(ago(i), 1)
    await page.open(lng)
    expect(lead()).toBe(text)
    expect([...card().querySelectorAll('.logbook-lead b')].map((b) => b.textContent))
      .toEqual(lng === 'en' ? ['Good', '26 of 28 days'] : ['Goed', '26 van 28 dagen'])
  })

  it('leaves the comparison out when before is null', async () => {
    page.server.moods.set(ago(40), 3)
    page.server.events = [event('sauna', ago(40)), event('sauna', ago(3)), event('sauna', ago(2))]
    await page.open()
    expect(lead()).toBe('You logged 2 of 28 days.')
    expect(rows()).toEqual(['Sauna: 2 times'])
    expect(card().querySelector('.logbook-caption')!.textContent).not.toContain('before that')
  })

  it.each([
    ['en', 'You logged 5 of 9 days since Sep 15.'],
    ['nl', 'Je logde op 5 van 9 dagen sinds 15 sep.'],
  ])('says since when, for someone who began inside the 4 weeks (%s)', async (lng, text) => {
    for (const day of ['2026-09-15', '2026-09-17', '2026-09-18', '2026-09-20', '2026-09-23']) page.server.notes.set(day, 'x')
    await page.open(lng)
    expect(lead()).toBe(text)
  })

  it.each([
    ['en', 'You logged 1 of 1 day since Sep 23.'],
    ['nl', 'Je logde op 1 van 1 dag sinds 23 sep.'],
  ])('says 1 of 1 day on the first day (%s)', async (lng, text) => {
    moods(1)
    await page.open(lng)
    expect(lead()).toBe(text)
  })
})

describe('the header', () => {
  const line = () => page.container.querySelector('.dash-date')!.textContent!.replaceAll(/[\u2009\u202f]/g, ' ')

  it.each([
    ['en', 'Logbook'],
    ['nl', 'Logboek'],
  ])('says the span and the number of logged days (%s)', async (lng, name) => {
    page.server.notes.set('2026-07-20', 'x')
    page.server.notes.set(TODAY, 'x')
    await page.open(lng)
    expect(page.container.querySelector('h1')!.textContent).toBe(name)
    expect(line()).toBe(lng === 'en' ? 'Jul 20 – Sep 23, 2026 · 2 days logged' : '20 jul – 23 sep 2026 · 2 dagen gelogd')
  })

  it.each([['en', 'Wed, Sep 23, 2026'], ['nl', 'wo 23 sep 2026']])('says only the date before anything was logged (%s)', async (lng, text) => {
    await page.open(lng)
    expect(line()).toBe(text)
  })
})

describe('the rows', () => {
  it.each([
    ['en', false, ['Alcohol: 1 time, 2 before that', 'Caffeine: 3 times, 1 before that', 'Sauna: 0 times, 1 before that']],
    ['nl', false, ['Alcohol: 1 keer, 2 daarvoor', 'Cafeïne: 3 keer, 1 daarvoor', 'Sauna: 0 keer, 1 daarvoor']],
    ['en', true, ['Alcohol: 1 · 2 before', 'Caffeine: 3 · 1 before', 'Sauna: 0 · 1 before']],
    ['nl', true, ['Alcohol: 1 · 2 daarvoor', 'Cafeïne: 3 · 1 daarvoor', 'Sauna: 0 · 1 daarvoor']],
  ])('says how often, now and before (%s, phone: %s)', async (lng, phone, expected) => {
    page.phone = phone
    page.server.notes.set(ago(60), 'x')
    page.server.events = [
      event('caffeine', TODAY, '08:00'), event('caffeine', TODAY, '14:00'), event('caffeine', ago(5)), event('caffeine', ago(30)),
      event('alcohol', ago(4)), event('alcohol', ago(33)), event('alcohol', ago(34)), event('sauna', ago(50)),
    ]
    await page.open(lng)
    expect(rows()).toEqual(expected)
    expect([...card().querySelectorAll('.logbook-row-count b')].map((b) => b.textContent)[0]).toBe(phone ? '1' : lng === 'en' ? '1 time' : '1 keer')
  })

  it('draws a bigger dot for more than once', async () => {
    page.server.events = [event('caffeine', TODAY, '08:00'), event('caffeine', TODAY, '14:00'), event('caffeine', ago(5))]
    await page.open()
    const sizes = [...card().querySelectorAll('.logbook-row circle')].map((dot) => Number(dot.getAttribute('r')))
    expect(sizes).toHaveLength(2)
    expect(sizes[1]!).toBeGreaterThan(sizes[0]!)
    expect(card().querySelector('.logbook-caption')!.textContent).toContain('big dot = more than once')
  })

  it.each([['en', 'since Aug 20'], ['nl', 'sinds 20 aug']])('says since when in place of a count, over a line (%s)', async (lng, text) => {
    page.server.notes.set(ago(60), 'x')
    page.server.events = [span('illness', '2026-08-20', '2026-08-30')]
    await page.open(lng)
    expect(rows()[0]).toMatch(new RegExp(`: ${text}$`))
    // From the edge, since it began before the drawing does, to the middle of the 4th column.
    const line = card().querySelector('.logbook-row line')!
    expect(line.getAttribute('x1')).toBe('0%')
    expect(line.getAttribute('x2')).toBe('12.5%')
  })

  it('shows 8 rows, and 11 after Show all 11', async () => {
    page.server.events = 'abcdefghijk'.split('').map((kind) => event(kind, ago(1)))
    await page.open()
    expect(rows()).toHaveLength(8)
    click(buttonIn(card(), 'Show all 11'))
    expect(rows()).toHaveLength(11)
  })
})

describe('the drawing', () => {
  it('breaks the mood line at a day without a mood', async () => {
    moods(10)
    page.server.moods.delete(ago(4))
    await page.open()
    expect(card().querySelector('.logbook-mood path')!.getAttribute('d')!.match(/M/g)).toHaveLength(2)
    expect(card().querySelectorAll('.logbook-mood circle')).toHaveLength(9)
  })

  it('leaves out the mood line without moods, and the rows without events', async () => {
    page.server.events = [event('sauna', ago(2))]
    await page.open()
    expect(card().querySelector('.logbook-mood')).toBeNull()
    expect(rows()).toHaveLength(1)
  })

  it('keeps the sentence alone when there are only notes', async () => {
    page.server.notes.set(ago(2), 'x')
    await page.open()
    expect(lead()).toBe('You logged 1 of 3 days since Sep 21.')
    expect(card().querySelector('.logbook-chart')).toBeNull()
  })

  it('has a table with a row per day', async () => {
    moods(1)
    page.server.events = [event('caffeine', TODAY, '08:00'), event('caffeine', TODAY, '14:00'), span('travel', ago(2), TODAY)]
    await page.open()
    const found = [...card().querySelectorAll('table.sr-only tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
    expect(found).toHaveLength(28)
    expect(found.at(-1)).toEqual(['Wednesday, September 23', 'Good', 'Caffeine ×2, Travel'])
    expect(found[0]).toEqual(['Thursday, August 27', 'no mood', 'nothing logged'])
  })

  it('says Note, not nothing logged, for a day that has only a note', async () => {
    moods(1)
    page.server.notes.set(ago(1), 'Slept in')
    await page.open()
    const row = [...card().querySelectorAll('table.sr-only tbody tr')].at(-2)!
    expect([...row.children].map((cell) => cell.textContent)).toEqual(['Tuesday, September 22', 'no mood', 'Note'])
  })

  it('leaves the names and counts readable: they are not inside a picture', async () => {
    page.server.events = [event('caffeine', TODAY, '08:00')]
    await page.open()
    expect(card().querySelector('.logbook-row-count')!.closest('[role="img"], [aria-hidden="true"]')).toBeNull()
    const picture = card().querySelector('.logbook-chart [role="img"]')!
    expect(picture.getAttribute('aria-label')).toBe('The last 4 weeks')
    expect(document.getElementById(picture.getAttribute('aria-describedby')!)!.querySelector('table')).not.toBeNull()
    expect([...card().querySelectorAll('.logbook-chart svg')].filter((svg) => svg.closest('[aria-hidden="true"]') === null)).toEqual([])
  })
})

describe('into a day', () => {
  it('moves between the days with the arrow keys, with one stop for Tab', async () => {
    moods(28)
    await page.open()
    expect(keys()).toHaveLength(28)
    expect(keys().filter((button) => button.tabIndex === 0)).toEqual([key(TODAY)])
    key(TODAY).focus()
    press(key(TODAY), 'ArrowLeft')
    expect(document.activeElement).toBe(key(ago(1)))
    expect(keys().filter((button) => button.tabIndex === 0)).toEqual([key(ago(1))])
    expect(key(ago(1)).getAttribute('aria-label')).toBe('Tuesday, September 22: Good')
    click(key(ago(1)))
    await page.settle()
    expect(title()).toBe('Log for yesterday')
    click(document.querySelector('dialog button[aria-label="Close"]')!)
    await page.settle()
    expect(document.activeElement).toBe(key(ago(1)))
  })

  it('opens the day under the pointer', async () => {
    moods(28)
    await page.open()
    const plot = card().querySelector('.logbook-plot')!
    plot.getBoundingClientRect = () => ({ left: 100, width: 280, right: 380, top: 0, bottom: 100, height: 100, x: 100, y: 0, toJSON: () => null })
    plot.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 139 }))
    await page.settle()
    expect(title()).toBe('Log for Sun, Aug 30')
  })

  it('opens the first day of a trip from a day in the middle of it', async () => {
    page.server.events = [span('travel', '2026-08-20', '2026-09-20'), span('illness', '2026-09-10', '2026-09-14')]
    page.server.moods.set('2026-09-13', 2)
    await page.open()
    const opened = async (day: string) => {
      click(key(day))
      await page.settle()
      const text = title()
      click(document.querySelector('dialog button[aria-label="Close"]')!)
      await page.settle()
      return text
    }
    expect(await opened(FROM)).toBe('Log for Thu, Aug 20')
    // Both reach over the 12th: the one that began last.
    expect(await opened('2026-09-12')).toBe('Log for Thu, Sep 10')
    // A day with something of its own is that day, and so is one with nothing over it.
    expect(await opened('2026-09-13')).toBe('Log for Sun, Sep 13')
    expect(await opened('2026-09-21')).toBe('Log for Mon, Sep 21')
  })
})

describe('without anything to draw', () => {
  it.each([['en', 'Nothing logged in the last 4 weeks.'], ['nl', 'Niets gelogd in de laatste 4 weken.']])('says so when older days exist (%s)', async (lng, text) => {
    page.server.notes.set(ago(70), 'x')
    await page.open(lng)
    expect(card().textContent).toContain(text)
    expect(lead()).toBeUndefined()
  })

  it.each([
    ['en', 'Nothing logged yet', 'Tap a face above to start. From then on this shows how you felt and what you logged, day by day.'],
    ['nl', 'Nog niets gelogd', 'Tik hierboven op een gezichtje om te beginnen. Vanaf dan zie je hier per dag hoe je je voelde en wat je logde.'],
  ])('says what will come on day one (%s)', async (lng, head, text) => {
    await page.open(lng)
    expect(card().textContent).toContain(head)
    expect(card().textContent).toContain(text)
  })

  it('shows its own retry when the read fails', async () => {
    page.server.handler = (req) => req.path === '/logbook/overview' ? failure('down', 500) : page.server.answer(req)
    moods(3)
    await page.open()
    expect(lead()).toBeUndefined()
    page.server.handler = (req) => page.server.answer(req)
    click(buttonIn(card(), 'Try again'))
    await page.settle()
    expect(lead()).toBe('You logged 3 of 3 days since Sep 21.')
  })
})
