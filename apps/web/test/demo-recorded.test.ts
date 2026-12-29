import { describe, it, expect } from 'vitest'
import { createDemoTransport } from '../src/demo/client.js'
import { DEMO_TODAY } from '../src/demo/overlay.js'

// Which of the app's pages the demo's rule lets through, by the reads a page is drawn from. That each
// of those pages then asks for nothing more is for demo/capture/links.tsx, on a real recording.
const P = '/api/v1/p/demo'
const READS = [
  '/api/auth/me',
  `${P}/glance?day=2026-08-05`, `${P}/night/2026-08-05`,
  `${P}/workout/aaa`, `${P}/sessions/aaa`, `${P}/sessions/bbb`,
  `${P}/activity/period?anchor=2026-08-03&range=week`, `${P}/sleep/period?anchor=2026-08-03&range=week&source=watch`,
  `${P}/activity/period?anchor=${DEMO_TODAY}&range=year`,
  // A night's traces and a workout's, both ending in the morning of 5 August.
  `${P}/intraday/window?endMs=1785906000000&metric=hrv&points=720&source=watch&startMs=1785880800000`,
  `${P}/intraday/window?endMs=1785906000000&metric=heart_rate&points=720&source=phone&startMs=1785880800000`,
]

async function loaded(): Promise<(to: string) => boolean> {
  const demo = createDemoTransport(async (file) => (file === 'manifest.json' ? Object.fromEntries(READS.map((url) => [url, 'body.json'])) : {}))
  expect(demo.opens('/?day=2020-01-01'), 'before the manifest is in').toBe(true)
  await demo.apiGet('/api/auth/me')
  return demo.opens
}

describe('the pages the demo opens', () => {
  it('are the days, nights, workouts and periods it has recorded', async () => {
    const opens = await loaded()
    const kept = ['/', '/?day=2026-08-05', `/?day=${DEMO_TODAY}`, '/sleep/night/2026-08-05', '/activity/aaa', '/activity/aaa#about',
      '/activity?range=week&on=2026-08-03', '/activity?range=week&on=2026-08-03&compare=year', '/activity?range=week&on=2026-08-03&source=all',
      '/activity?range=year', '/activity?range=day&on=2026-08-05', '/sleep?range=week&on=2026-08-03&source=watch', '/sleep?range=day&on=2026-08-05']
    expect(kept.filter((to) => !opens(to))).toEqual([])
    // bbb has only one of the two reads of its page.
    const left = ['/?day=2026-08-06', '/sleep/night/2026-08-06', '/activity/bbb', '/activity?range=month&on=2026-08-03',
      '/activity?range=week&on=2026-08-03&source=watch', '/activity?range=day&on=2026-08-06', '/sleep?range=day&on=2026-08-06', '/health?range=week&on=2026-08-03']
    expect(left.filter((to) => opens(to))).toEqual([])
  })

  it('are a night on one source only where its traces were recorded for that source', async () => {
    const opens = await loaded()
    expect(opens('/sleep/night/2026-08-05?source=watch')).toBe(true)
    // Two sources joined in this visit answer as the highest of them.
    expect(opens('/sleep/night/2026-08-05?source=device%3Awatch')).toBe(true)
    expect(opens('/sleep/night/2026-08-05?source=phone')).toBe(false)
  })

  it('are every page that shows no day or period of its own', async () => {
    const opens = await loaded()
    expect(['/records', '/logbook', '/settings', '/activity', '/sleep?source=phone'].filter((to) => !opens(to))).toEqual([])
  })
})
