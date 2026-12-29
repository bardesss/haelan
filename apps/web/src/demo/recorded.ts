import { ALL_SOURCES } from '../controls/source.js'
import { readQuery, routeParams } from '../router.js'
import { NIGHT_ROUTE, WORKOUT_ROUTE } from '../routePaths.js'
import { canonicalUrl } from './canonicalUrl.js'
import { DEMO_TODAY, demoLocalDate } from './overlay.js'

const PERSON = /^\/api\/v1\/p\/[^/]+/

/**
 * Whether a recording (`files`, its manifest) holds the page at an address, by the reads that page is
 * drawn from: a day, a night, a workout, or an overview page on a period. Any other page was
 * recorded, and so is each overview page as it opens, without a range in its address.
 *
 * demo/capture/links.tsx mounts every page the demo links to by this rule, so a page that starts to
 * need another read fails the capture rather than showing a visitor an error.
 */
export function recordedPages(files: Record<string, string>): (to: string) => boolean {
  const urls = Object.keys(files)
  const base = PERSON.exec(urls.find((url) => PERSON.test(url)) ?? '')?.[0] ?? ''
  const has = (read: string) => files[canonicalUrl(`${base}/${read}`)] !== undefined
  const hasDay = (day: string) => day === DEMO_TODAY || has(`glance?day=${day}`)
  const traced = tracedNights(urls)

  return (to) => {
    const [address = ''] = to.split('#')
    const [path = '', search = ''] = address.split('?')
    const query = readQuery(search)
    const named = query.get('source')
    const source = named === ALL_SOURCES ? null : named

    if (path === '/') return hasDay(query.get('day') ?? DEMO_TODAY)

    const night = routeParams(NIGHT_ROUTE, path)?.localDate
    if (night !== undefined) return has(`night/${night}`) && (source === null || traced.has(`${night} ${source}`))

    const workout = routeParams(WORKOUT_ROUTE, path)?.sessionId
    if (workout !== undefined) return ['workout', 'sessions'].every((read) => has(`${read}/${encodeURIComponent(workout)}`))

    const range = query.get('range')
    const page = /^\/(sleep|activity|health|recovery|weight|nutrition)$/.exec(path)?.[1]
    if (page === undefined || range === null) return true
    const on = query.get('on') ?? DEMO_TODAY
    // The Day range is no period: it opens the day, or on Sleep the night (usePeriodSource).
    if (range === 'day') return page === 'sleep' ? has(`night/${on}`) : hasDay(on)
    const read = new URLSearchParams({ anchor: on, range, ...(source !== null && { source }) })
    return has(`${page}/period?${read.toString()}`)
  }
}

/** The nights whose traces were recorded for one source, as "night source". By their HRV, which no workout asks for. */
function tracedNights(urls: string[]): Set<string> {
  return new Set(urls.flatMap((url) => {
    const [path = '', search = ''] = url.split('?')
    const query = readQuery(search)
    if (!path.endsWith('/intraday/window') || query.get('metric') !== 'hrv') return []
    return [`${demoLocalDate(Number(query.get('endMs')))} ${query.get('source')}`]
  }))
}
