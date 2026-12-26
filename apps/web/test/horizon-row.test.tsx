// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { USER_HORIZON_CHOICES } from '@haelan/core'
import { backfillHorizonKey } from '../src/data/useBackfillHorizon.js'
import { answers, held, openSettings } from './settingsPage.js'

const HORIZON = 'GET /api/settings/backfill-horizon'
const SAVE = 'PUT /api/settings/backfill-horizon'
const FIVE = USER_HORIZON_CHOICES.at(-1)!

type Page = Awaited<ReturnType<typeof openSettings>>
const radios = (page: Page, name = 'How far back') => [...page.body(name).querySelectorAll<HTMLInputElement>('input[type=radio]')]
const picked = (page: Page) => radios(page).filter((one) => one.checked).map((one) => one.closest('label')!.textContent)

describe('How far back', () => {
  it.each([[365, '1 year', '1 jaar'], [730, '2 years', '2 jaar'], [1825, '5 years', '5 jaar']])('says how it stands: %i days', async (days, en, nl) => {
    const server = { ...answers(), [HORIZON]: { days, choices: [...USER_HORIZON_CHOICES] } }
    expect((await openSettings({ server })).value('How far back')).toBe(en)
    expect((await openSettings({ server, lng: 'nl' })).value('Hoe ver terug')).toBe(nl)
  })

  it('offers what the server offers, as one group with a name, and says what it means', async () => {
    const page = await openSettings()
    await page.open('How far back')
    expect(radios(page).map((one) => one.closest('label')!.textContent)).toEqual(['1 year', '2 years', '5 years'])
    expect(new Set(radios(page).map((one) => one.name)).size).toBe(1)
    expect(page.body('How far back').querySelector('fieldset > legend')!.textContent).toBe('How far back')
    expect(picked(page)).toEqual(['2 years'])
    const text = page.body('How far back').textContent
    expect(text).toContain('The last year comes in minute by minute, older days as one figure a day. Five years takes hardly more space than one.')
    expect(text).not.toContain('GB')
  })

  it.each([
    ['the server has no Google key', { step: 'done', companionMode: true, googleClientConfigured: false }],
    ['that is not known', { refuse: 'broken', status: 500 }],
  ])('is not there when %s', async (_name, state) => {
    const page = await openSettings({ server: { ...answers(), 'GET /api/setup/state': state } })
    expect(page.names('server')).toEqual(['Address', 'Backups', 'Storage', 'Updates', 'Map under routes', 'History'])
    expect(page.sent.map(({ call }) => call)).not.toContain(HORIZON)
  })

  it('opens for its own address, though it comes in after the other rows', async () => {
    const page = await openSettings({ at: '/settings#how-far-back' })
    expect(page.isOpen('How far back')).toBe(true)
  })

  it('saves the pick, and shows it at once', async () => {
    const page = await openSettings({ server: { ...answers(), [SAVE]: { backfillHorizonDays: FIVE } } })
    await page.open('How far back')
    const save = page.button('Save', page.body('How far back'))
    expect(save.getAttribute('aria-disabled')).toBe('true')
    await page.press(radios(page).at(-1)!)
    expect(page.writes()).toEqual([])
    await page.press(save)
    expect(page.writes()).toEqual([{ call: SAVE, body: { days: FIVE } }])
    expect(page.value('How far back')).toBe('5 years')
    expect(page.body('How far back').querySelector('[role=status]')!.textContent).toBe('Saved.')
  })

  it('shows a refusal, and keeps the old value and the pick', async () => {
    const page = await openSettings({ server: { ...answers(), [SAVE]: { refuse: 'not now' } } })
    await page.open('How far back')
    await page.press(radios(page).at(-1)!)
    await page.press(page.button('Save', page.body('How far back')))
    expect(page.alert()).toBe('not now')
    expect(page.value('How far back')).toBe('2 years')
    expect(picked(page)).toEqual(['5 years'])
  })

  it('puts the pick back on Cancel, and closes', async () => {
    const page = await openSettings()
    await page.open('How far back')
    await page.press(radios(page)[0]!)
    await page.press(page.button('Cancel', page.body('How far back')))
    expect(page.isOpen('How far back')).toBe(false)
    await page.open('How far back')
    expect(picked(page)).toEqual(['2 years'])
    expect(page.writes()).toEqual([])
  })

  it('keeps a pick made while the one before it is being saved', async () => {
    const { answer, give } = held()
    const page = await openSettings({ server: { ...answers(), [SAVE]: answer } , settle: false })
    await page.open('How far back')
    await page.press(radios(page).at(-1)!)
    await page.press(page.button('Save', page.body('How far back')))
    await page.press(radios(page)[0]!)
    give({ backfillHorizonDays: FIVE })
    await page.beat()
    expect(page.value('How far back')).toBe('5 years')
    expect(picked(page)).toEqual(['1 year'])
  })

  it('keeps what was saved when an older read answers after it', async () => {
    const { answer, give } = held()
    const old = { days: 730, choices: [...USER_HORIZON_CHOICES] }
    let reads = 0
    const page = await openSettings({
      server: { ...answers(), [HORIZON]: () => (reads++ === 0 ? old : answer()), [SAVE]: { backfillHorizonDays: FIVE } }, settle: false,
    })
    await page.open('How far back')
    void page.client.invalidateQueries({ queryKey: backfillHorizonKey() })
    await page.beat()
    expect(reads).toBe(2)
    await page.press(radios(page).at(-1)!)
    await page.press(page.button('Save', page.body('How far back')))
    expect(page.value('How far back')).toBe('5 years')
    give(old)
    await page.beat()
    expect(page.value('How far back')).toBe('5 years')
  })
})
