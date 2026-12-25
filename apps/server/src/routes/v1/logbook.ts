import type { FastifyInstance } from 'fastify'
import { ConfigError, readLogbookSource, requireDate } from '@haelan/core'
import { SEED_KINDS } from '@haelan/core/event-kinds'
import { MAX_SEARCH_LENGTH, overviewOf, pageOf } from '@haelan/core/logbook'
import { personAndToday, personIdOf, personQueryOf, sendHashed } from './shared.ts'

interface PersonParams { personId: string }
// Unknown rather than string: a parameter given twice arrives as an array.
interface PageQuery { before?: unknown, q?: unknown, kinds?: unknown }

function optionalText(value: unknown, name: string): string | null {
  if (value === undefined) return null
  if (typeof value !== 'string') throw new ConfigError(`${name} must be given once`)
  return value
}

/**
 * The Logbook page's two reads. Every rule is in core's api/logbook.ts, which the demo runs as
 * well; these routes only check what was asked and hand over the person's record.
 */
export function registerLogbookRoutes(app: FastifyInstance): void {
  app.get<{ Params: PersonParams }>('/p/:personId/logbook/overview', async (request, reply) => {
    const { person, today } = personAndToday(app, personIdOf(request))
    return sendHashed(reply, request, overviewOf(readLogbookSource(app.haelan.instance, person), today))
  })

  app.get<{ Params: PersonParams, Querystring: PageQuery }>('/p/:personId/logbook', async (request, reply) => {
    const { person, today } = personAndToday(app, personIdOf(request))

    const before = optionalText(request.query.before, 'before')
    if (before !== null) requireDate('before', before)
    const query = (optionalText(request.query.q, 'q') ?? '').trim()
    if (query.length > MAX_SEARCH_LENGTH) throw new ConfigError(`q is longer than ${MAX_SEARCH_LENGTH} characters`)
    // Only the web app knows what a seed kind is called on screen, so it names the ones that match.
    const kinds = (optionalText(request.query.kinds, 'kinds') ?? '').split(',').filter((kind) => kind !== '')
    const unknown = kinds.find((kind) => !SEED_KINDS.includes(kind))
    if (unknown !== undefined) throw new ConfigError(`kinds names '${unknown}', which is not a known kind`)

    // The rule /glance?day= opens a day by. For any other day it would send the reader to the
    // nearest day with data.
    const q = personQueryOf(request)
    const opensDashboard = (day: string): boolean =>
      day === today || (day < today && q.daysWithData({ from: day, to: day }).length > 0)

    return sendHashed(reply, request, pageOf(readLogbookSource(app.haelan.instance, person), { before, query, kinds }, opensDashboard))
  })
}
