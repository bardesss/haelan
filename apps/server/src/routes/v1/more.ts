import type { FastifyInstance } from 'fastify'
import { readLogbookSource } from '@haelan/core'
import type { MoreOverview } from '@haelan/core'
import { roundKcal } from './nutrition.ts'
import { roundBody } from './period.ts'
import { personAndToday, personIdOf, personQueryOf, roundTo, sendHashed } from './shared.ts'

interface PersonParams { personId: string }

/**
 * Each number as the page behind it sends it: body age to a tenth, weight to 100 g, calories in
 * tens. The counts are whole, and a record already comes in the whole unit it is printed in.
 */
export function roundMoreOverview(more: MoreOverview): MoreOverview {
  const { bodyAge, weight, nutrition } = more
  return {
    ...more,
    bodyAge: bodyAge === null ? null : { years: roundTo(1, bodyAge.years) },
    weight: weight === null ? null : { ...weight, grams: roundBody('grams', weight.grams) },
    nutrition: nutrition === null ? null : { ...nutrition, kcal: nutrition.kcal === null ? null : roundKcal(nutrition.kcal) },
  }
}

/**
 * GET /p/:personId/more: one number for each page behind the app's More page, so opening it takes one
 * request instead of six. No parameters: it is always about today. `nutrition` is null for somebody
 * whose menu on the website has no Nutrition either. Hashed, since no stamp covers all it reads.
 */
export function registerMoreRoutes(app: FastifyInstance): void {
  app.get<{ Params: PersonParams }>('/p/:personId/more', async (request, reply) => {
    const { person, today } = personAndToday(app, personIdOf(request))
    const more = personQueryOf(request).moreOverview({
      today,
      excludedDataTypes: app.haelan.stores.excludedDataTypes.listFor(person.id),
      logbook: readLogbookSource(app.haelan.instance, person),
    })
    return sendHashed(reply, request, roundMoreOverview(more))
  })
}
