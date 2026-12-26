// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import type { VacuumDeclineReason } from '../src/data/useMaintenance.js'
import { APP_VERSION } from '../src/pages/settings/project.js'
import { DAY, answers, held, maintenance, openSettings, rebuilt } from './settingsPage.js'

const update = (over: object) => ({ 'GET /api/settings/update': { enabled: true, latest: null, checkedAtMs: null, reachable: true, ...over } })
const kept = (over: Parameters<typeof maintenance>[0]) => ({ 'GET /api/settings/maintenance': maintenance(over) })
const history = (people: ReturnType<typeof rebuilt>[], rebuildInFlight = false) => ({ 'GET /api/settings/rebuild': { people, rebuildInFlight } })
const backup = (daysAgo: number, bytes = 128_000_000) => [{ name: 'haelan-1.sqlite', takenAtMs: Date.now() - daysAgo * DAY, bytes }]

describe('This server', () => {
  const values: [string, string, object, string, string, string | null][] = [
    ['Address', 'Adres', {}, 'https://haelan.example.com', 'https://haelan.example.com', null],
    ['Backups', 'Back-ups', kept({}), 'Today, 128 MB · keeps 7', 'Vandaag, 128 MB · bewaart er 7', null],
    ['Backups', 'Back-ups', kept({ backups: backup(1, 1_500_000), keep: 1 }), 'Yesterday, 1.5 MB · keeps 1', 'Gisteren, 1,5 MB · bewaart er 1', null],
    ['Backups', 'Back-ups', kept({ backups: [] }), 'None yet · every 24 hours', 'Nog geen · elke 24 uur', null],
    ['Backups', 'Back-ups', kept({ backups: [], intervalHours: 1 }), 'None yet · every hour', 'Nog geen · elk uur', null],
    ['Backups', 'Back-ups', kept({ keep: 0 }), 'Off', 'Uit', 'problem'],
    ['Storage', 'Opslag', {}, '131 MB · 2 MB empty', '131 MB · 2 MB leeg', null],
    ['Updates', 'Updates', update({ enabled: false }), 'Not checked', 'Niet gecontroleerd', null],
    ['Updates', 'Updates', update({}), 'Not known yet', 'Nog niet bekend', null],
    ['Updates', 'Updates', update({ reachable: false }), 'Could not reach GitHub', 'GitHub niet bereikbaar', null],
    ['Updates', 'Updates', update({ latest: APP_VERSION }), 'Up to date', 'Bijgewerkt', null],
    ['Updates', 'Updates', update({ latest: '99.0.0' }), '99.0.0 is out', '99.0.0 is uit', 'news'],
    ['Map under routes', 'Kaart onder routes', {}, 'Off', 'Uit', null],
    ['Map under routes', 'Kaart onder routes', { 'GET /api/settings/route-basemap': { enabled: true } }, 'On', 'Aan', null],
    ['History', 'Geschiedenis', {}, 'Complete for everyone', 'Compleet voor iedereen', null],
    ['History', 'Geschiedenis', history([rebuilt('Alex', { lastSuccessAtMs: null })]), 'Nothing rebuilt yet', 'Nog niets herbouwd', null],
    ['History', 'Geschiedenis', history([rebuilt('Alex'), rebuilt('Robin', { quarantined: true, awaitingRebuild: true })]), 'Incomplete for Robin', 'Onvolledig voor Robin', 'problem'],
    ['History', 'Geschiedenis', history([rebuilt('Alex', { droppedPages: 1 }), rebuilt('Robin', { producedNothing: true })]), 'Incomplete for 2 people', 'Onvolledig voor 2 mensen', 'problem'],
    ['History', 'Geschiedenis', history([rebuilt('Robin', { awaitingRebuild: true, producedNothing: true })]), 'Waiting for a restart', 'Wacht op een herstart', null],
    ['History', 'Geschiedenis', history([rebuilt('Robin', { awaitingRebuild: true })], true), 'Rebuilding now', 'Wordt nu herbouwd', null],
  ]
  for (const [name, naam, over, en, nl, tone] of values) {
    it(`${name} says "${en}"`, async () => {
      const server = { ...answers(), ...over }
      const page = await openSettings({ server })
      expect(page.value(name)).toBe(en)
      expect(page.tone(name)).toBe(tone)
      expect((await openSettings({ server, lng: 'nl' })).value(naam)).toBe(nl)
    })
  }

  it('gives a backup from longer ago its date', async () => {
    const page = await openSettings({ server: { ...answers(), ...kept({ backups: backup(5) }) } })
    expect(page.value('Backups')).toMatch(/^[A-Z][a-z]{2} \d+(, \d{4})?, 128 MB · keeps 7$/)
  })

  it('keeps the rows of one failed read apart from the rest', async () => {
    const server = { ...answers(), 'GET /api/settings/maintenance': { refuse: 'broken', status: 500 } }
    const page = await openSettings({ server })
    expect([page.value('Backups'), page.value('Storage')]).toEqual(['Could not load', 'Could not load'])
    expect(page.value('Address')).toBe('https://haelan.example.com')
    await page.open('Storage')
    server['GET /api/settings/maintenance'] = maintenance() as never
    await page.press(page.button('Try again'))
    expect([page.value('Backups'), page.value('Storage')]).toEqual(['Today, 128 MB · keeps 7', '131 MB · 2 MB empty'])
  })
})

describe('Address', () => {
  it('warns and shows the redirect address only once the address differs, and saves that one field', async () => {
    const server: ReturnType<typeof answers> = {
      ...answers(), 'PUT /api/settings/instance-url': { baseUrl: 'https://new.example.com', redirectUri: 'https://new.example.com/oauth/callback' },
    }
    const page = await openSettings({ server })
    await page.open('Address')
    const input = page.body('Address').querySelector('input')!
    expect(page.alert()).toBeUndefined()
    await page.type(input, 'https://haelan.example.com/')
    expect(page.alert()).toBeUndefined()
    expect(page.button('Save address').getAttribute('aria-disabled')).toBe('true')
    await page.type(input, 'https://new.example.com')
    expect(page.alert()).toBe('First add the address below in the Google Cloud console. If you skip it, syncing goes on, but nobody can connect or reconnect Google.')
    expect(page.body('Address').querySelector('.copy-value')!.textContent).toBe('https://new.example.com/oauth/callback')
    await page.press(page.button('Save address'))
    expect(page.writes()).toEqual([{ call: 'PUT /api/settings/instance-url', body: { baseUrl: 'https://new.example.com' } }])
    expect(page.value('Address')).toBe('https://new.example.com')
    expect(page.body('Address').querySelector('[role=status]')!.textContent).toBe('Saved.')
    expect(page.alert()).toBeUndefined()
    // The phone steps on the same page take theirs from the session.
    await page.open('Android phone')
    expect(page.body('Android phone').querySelector('code')!.textContent).toBe('https://new.example.com')
  })

  it('shows why an address was refused and keeps it', async () => {
    const page = await openSettings({ server: { ...answers(), 'PUT /api/settings/instance-url': { refuse: 'needs https' } } })
    await page.open('Address')
    const input = page.body('Address').querySelector('input')!
    await page.type(input, 'http://x.example.com')
    await page.press(page.button('Save address'))
    expect(page.body('Address').textContent).toContain('That address was not saved: needs https')
    expect(input.value).toBe('http://x.example.com')
    await page.open('Address')
    expect(page.value('Address')).toBe('Not saved')
  })
})

describe('what is typed during a save', () => {
  it('stays, and can be saved after it', async () => {
    const answer = held()
    const page = await openSettings({ server: { ...answers(), 'PUT /api/settings/instance-url': answer.answer }, settle: false })
    await page.open('Address')
    const input = page.body('Address').querySelector('input')!
    await page.type(input, 'https://new.example.com')
    await page.press(page.button('Save address'))
    await page.type(input, 'https://newer.example.com')
    answer.give({ baseUrl: 'https://new.example.com', redirectUri: 'https://new.example.com/oauth/callback' })
    await page.beat()
    expect(page.value('Address')).toBe('https://new.example.com')
    expect(input.value).toBe('https://newer.example.com')
    expect(page.button('Save address').getAttribute('aria-disabled')).toBeNull()
  })
})

describe('Backups', () => {
  it('shows why the numbers were refused, keeps both, and says Not saved once closed', async () => {
    const page = await openSettings({
      server: { ...answers(), 'PUT /api/settings/maintenance/backup-policy': { refuse: 'at most 365' } },
    })
    await page.open('Backups')
    const [keep, hours] = [...page.body('Backups').querySelectorAll('input')]
    await page.type(keep!, '400')
    await page.type(hours!, '12')
    await page.press(page.button('Save backup schedule'))
    expect(page.alert()).toContain('at most 365')
    expect([keep!.value, hours!.value]).toEqual(['400', '12'])
    await page.open('Backups')
    expect(page.value('Backups')).toBe('Not saved')
  })

  it('saves both numbers together, and says that 0 turns them off before that', async () => {
    const server: ReturnType<typeof answers> = { ...answers() }
    server['PUT /api/settings/maintenance/backup-policy'] = (body: unknown) => {
      server['GET /api/settings/maintenance'] = maintenance(body as object)
      return body
    }
    const page = await openSettings({ server })
    await page.open('Backups')
    const [keep] = [...page.body('Backups').querySelectorAll('input')]
    await page.type(keep!, '')
    expect(page.button('Save backup schedule').getAttribute('aria-disabled')).toBe('true')
    expect(page.body('Backups').textContent).not.toContain('This turns backups off.')
    await page.type(keep!, '0')
    expect(page.body('Backups').textContent).toContain('This turns backups off.')
    await page.press(page.button('Save backup schedule'))
    expect(page.writes()).toEqual([{ call: 'PUT /api/settings/maintenance/backup-policy', body: { keep: 0, intervalHours: 24 } }])
    expect(page.value('Backups')).toBe('Off')
    expect(page.buttons('Backups')).not.toContain('Back up now')
  })

  it('makes one now, and links to the last one with the note about instance.key', async () => {
    const page = await openSettings({
      server: { ...answers(), 'POST /api/settings/maintenance/backup': { ran: true, name: 'new.sqlite', takenAtMs: 1, bytes: 9_000_000 } },
    })
    await page.open('Backups')
    const link = page.body('Backups').querySelector('a')!
    expect(link.textContent).toBe('Download the last one')
    expect(link.getAttribute('href')).toBe('/api/settings/maintenance/backups/haelan-1.sqlite/download')
    expect(page.body('Backups').textContent).toContain('instance.key stays here')
    await page.press(page.button('Back up now'))
    expect(page.body('Backups').textContent).toContain('Saved new.sqlite (9 MB).')
  })

  it('says why no backup was made', async () => {
    const page = await openSettings({
      server: { ...answers(), 'POST /api/settings/maintenance/backup': { ran: false, reason: 'rebuild_in_progress' } },
    })
    await page.open('Backups')
    await page.press(page.button('Back up now'))
    expect(page.body('Backups').textContent).toContain('The database is still settling after a restart.')
  })

  it('says so when making one failed', async () => {
    const page = await openSettings({ server: { ...answers(), 'POST /api/settings/maintenance/backup': { refuse: 'disk full', status: 500 } } })
    await page.open('Backups')
    await page.press(page.button('Back up now'))
    expect(page.alert()).toContain('disk full')
  })

  it('has nothing to download before the first one', async () => {
    const page = await openSettings({ server: { ...answers(), ...kept({ backups: [] }) } })
    await page.open('Backups')
    expect(page.body('Backups').querySelector('a')).toBeNull()
    expect(page.body('Backups').textContent).not.toContain('instance.key')
  })

  it('explains a database restored without instance.key', async () => {
    const page = await openSettings({ session: { credentialsUnreadable: true } })
    await page.open('Backups')
    expect(page.body('Backups').textContent).toMatch(/^Your health data is safe and still here\./)
  })
})

describe('Storage', () => {
  const freed = { ran: true, before: {}, after: {}, reclaimedBytes: 12_000_000, ms: 1 }
  const outcomes: [string, object, string][] = [
    ['freed', { ...freed, checkpointed: true }, 'Reclaimed 12 MB.'],
    ['freed, the file shrinks later', { ...freed, checkpointed: false }, 'Reclaimed 12 MB, but another connection was mid-read'],
    ...([
      ['below_fraction', "There isn't enough dead space yet"], ['below_floor', 'The dead space is real, but too small'],
      ['not_enough_disk', 'There is not enough free disk'], ['rebuild_in_progress', 'The database is still settling'],
    ] satisfies [VacuumDeclineReason, string][]).map(([reason, says]): [string, object, string] => [reason, { ran: false, reason }, says]),
  ]
  for (const [what, answer, says] of outcomes) {
    it(`says what freeing up space did: ${what}`, async () => {
      const page = await openSettings({ server: { ...answers(), 'POST /api/settings/maintenance/reclaim': answer } })
      await page.open('Storage')
      await page.press(page.button('Free up space'))
      expect(page.body('Storage').querySelector('[role=status]')!.textContent).toContain(says)
      expect(page.body('Storage').querySelector('.field-error')).toBeNull()
    })
  }

  it('keeps the button and the reason when the disk turns out too full', async () => {
    const server: ReturnType<typeof answers> = { ...answers() }
    server['POST /api/settings/maintenance/reclaim'] = () => {
      server['GET /api/settings/maintenance'] = maintenance({ vacuumBlocked: true })
      return { ran: false, reason: 'not_enough_disk' }
    }
    const page = await openSettings({ server })
    await page.open('Storage')
    const button = page.button('Free up space')
    button.focus()
    await page.press(button)
    expect(page.body('Storage').querySelector('[role=status]')!.textContent).toContain('There is not enough free disk')
    expect(document.activeElement).toBe(button)
  })

  it('has no button when the disk is too full for it', async () => {
    const page = await openSettings({ server: { ...answers(), ...kept({ vacuumBlocked: true }) } })
    await page.open('Storage')
    expect(page.buttons('Storage')).toEqual([])
    expect(page.body('Storage').querySelector('.field-error')!.textContent).toContain('There is not enough free disk')
  })
})

describe('Updates and Map under routes', () => {
  for (const [name, path, says] of [
    ['Updates', '/api/settings/update', 'GitHub sees a request from this instance'],
    ['Map under routes', '/api/settings/route-basemap', 'OpenFreeMap sees the coordinates'],
  ] as const) {
    it(`${name} says what others get to see, and sends nothing before Save`, async () => {
      const page = await openSettings({ server: { ...answers(), [`PUT ${path}`]: { enabled: true, latest: null, checkedAtMs: null, reachable: true } } })
      await page.open(name)
      expect(page.body(name).textContent).toContain(says)
      const box = page.body(name).querySelector('input')!
      await page.press(box)
      expect(page.writes()).toEqual([])
      const save = page.button('Save', page.body(name))
      save.focus()
      await page.press(save)
      expect(page.writes()).toEqual([{ call: `PUT ${path}`, body: { enabled: true } }])
      expect(page.value(name)).toBe(name === 'Updates' ? 'Not known yet' : 'On')
      expect(document.activeElement).toBe(save)
    })
  }
})

describe('History', () => {
  it('opens by itself when something is missing, and names only who it is about', async () => {
    const page = await openSettings({ server: { ...answers(), ...history([rebuilt('Alex'), rebuilt('Robin', { droppedPages: 3 })]) } })
    expect(page.isOpen('History')).toBe(true)
    expect(page.body('History').textContent).toContain("3 pages of Robin's history could not be rebuilt")
    expect(page.body('History').textContent).not.toContain('Alex')
  })

  it('stays closed while waiting, and does not open when all is well', async () => {
    const waiting = await openSettings({ server: { ...answers(), ...history([rebuilt('Robin', { awaitingRebuild: true })]) } })
    expect(waiting.isOpen('History')).toBe(false)
    const well = await openSettings()
    expect(well.row('History').querySelector('button')).toBeNull()
  })
})
