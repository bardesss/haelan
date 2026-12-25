// @vitest-environment happy-dom
// The states in the design's table, one by one: which cards the page shows and what they say.
import { describe, it, expect, vi } from 'vitest'
import { addDays } from '../src/controls/range.js'
import { event, failure } from './logbookServer.js'
import { LogbookPage } from './logbookPage.js'

const TODAY = '2026-09-23'
const ago = (days: number) => addDays(TODAY, -days)
const page = new LogbookPage(TODAY, {
  set: (now) => { vi.useFakeTimers({ toFake: ['Date'], now }) }, reset: () => { vi.useRealTimers() },
})

const WORDS = {
  en: { weeks: 'The last 4 weeks', all: 'All days', never: 'Nothing logged yet', quiet: 'Nothing logged in the last 4 weeks.', before: 'before that', older: 'Show older days', failed: 'This did not load.' },
  nl: { weeks: 'De laatste 4 weken', all: 'Alle dagen', never: 'Nog niets gelogd', quiet: 'Niets gelogd in de laatste 4 weken.', before: 'daarvoor', older: 'Toon oudere dagen', failed: 'Dit kon niet worden geladen.' },
}

describe.each(['en', 'nl'] as const)('the page (%s)', (lng) => {
  const w = WORDS[lng]
  const weeks = () => page.card(w.weeks)
  const all = () => page.card(w.all)
  const form = () => page.container.querySelector('.logbook-log .log-body')

  it('has the form and one card when nothing was ever logged', async () => {
    await page.open(lng)
    expect(form()).not.toBeNull()
    expect(weeks()!.textContent).toContain(w.never)
    expect(all()).toBeNull()
    expect(page.container.querySelectorAll('.card')).toHaveLength(2)
  })

  it('has all three cards from the first entry on, without a comparison', async () => {
    page.server.events = [event('sauna', TODAY)]
    await page.open(lng)
    expect(weeks()!.querySelectorAll('.logbook-row circle')).toHaveLength(1)
    expect(all()!.querySelectorAll('.logbook-day')).toHaveLength(1)
    expect(weeks()!.textContent).not.toContain(w.before)
  })

  it('compares from 56 days on', async () => {
    page.server.events = [event('sauna', ago(55)), event('sauna', TODAY)]
    await page.open(lng)
    expect(weeks()!.querySelector('.logbook-row')!.textContent).toContain(w.before)
  })

  it('keeps All days when the last 4 weeks are empty', async () => {
    page.server.notes.set(ago(40), 'x')
    await page.open(lng)
    expect(weeks()!.textContent).toContain(w.quiet)
    expect(all()!.querySelectorAll('.logbook-day')).toHaveLength(1)
  })

  it('has no drawing for notes alone', async () => {
    page.server.notes.set(ago(1), 'x')
    await page.open(lng)
    expect(weeks()!.querySelector('.logbook-lead')).not.toBeNull()
    expect(weeks()!.querySelector('.logbook-chart')).toBeNull()
  })

  it('has no rows for moods alone', async () => {
    page.server.moods.set(ago(1), 3)
    await page.open(lng)
    expect(weeks()!.querySelector('.logbook-mood')).not.toBeNull()
    expect(weeks()!.querySelector('.logbook-row')).toBeNull()
  })

  it('shows years 14 days at a time', async () => {
    for (let i = 0; i < 800; i += 3) page.server.notes.set(ago(i), 'x')
    await page.open(lng)
    expect(all()!.querySelectorAll('.logbook-day')).toHaveLength(14)
    expect(all()!.textContent).toContain(w.older)
  })

  it.each([
    ['the overview', '/logbook/overview', (): Element | null => weeks()],
    ['the list', '/logbook', (): Element | null => all()],
  ])('keeps the rest when %s fails', async (_name, route, failing) => {
    page.server.moods.set(TODAY, 4)
    page.server.handler = (req) => req.path.split('?')[0] === route ? failure('down', 500) : page.server.answer(req)
    await page.open(lng)
    expect(failing()!.textContent).toContain(w.failed)
    expect(form()).not.toBeNull()
    expect(page.container.textContent!.split(w.failed)).toHaveLength(2)
  })
})
