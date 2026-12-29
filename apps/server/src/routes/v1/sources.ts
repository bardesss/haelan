import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  ConfigError, DEFAULT_LIST, effectiveTimezone, fallbackOrder, getSource, localDateInZone,
  readReportingDates, readSourceActivity, rowChoice,
} from '@haelan/core'
import type { NamedSource, SourceActivity, SourceGroup } from '@haelan/core'
import { errorBody, statusFor } from '../../api/envelope.ts'
import { sendHashed } from './shared.ts'

interface PersonParams { personId: string }
interface SourceParams extends PersonParams { sourceId: string }
interface AliasBody { alias?: unknown }
interface PriorityBody { sourceIds?: unknown }
interface PanelBody { visible?: unknown }
interface JoinBody { with?: unknown }

/**
 * The listing this project has never had, and the rename it enables.
 *
 * A rename enqueues no re-derive and marks no day dirty: a name is not an input to any derived
 * value, which makes these the only write routes on this surface with no invalidation to think
 * about. Nothing here bumps DERIVATION_VERSION or MAPPING_VERSION.
 */
export function registerSourceRoutes(app: FastifyInstance): void {
  const aliases = () => app.haelan.instance.sourceAliases

  app.get<{ Params: PersonParams, Querystring: { activity?: string } }>('/p/:personId/sources', async (request, reply) => {
    const { personId } = request.params
    const person = app.haelan.stores.people.get(personId)
    const named = aliases().listNamed(personId, person?.timezone)
    const groups = app.haelan.instance.sourceGroups.list(personId, named)
    // Opt in, because this listing is not only the settings card's. useSourceNames backs
    // ControlRow and IntradayHeartRate too, so every page in the app hits this route for the
    // names alone - and computing staleness measured 19-60ms against a real archive, growing
    // with the daily row count and the number of people. One caller shows it; one caller asks.
    if (request.query.activity !== '1') {
      return sendHashed(reply, request, { items: named, groups })
    }
    // Composed here rather than inside the store: a name is stored state and an activity is
    // computed from `daily`, and NamedSource is shared with M4's tools, which want neither.
    //
    // Today is the person's own civil date, not the server's: a source is judged against the
    // household's day, which is the same reason every derived row is keyed by a local date.
    const today = todayOf(app, personId)
    const dates = readReportingDates(app.haelan.instance.db, personId)
    const activity = new Map(
      readSourceActivity(app.haelan.instance.db, personId, { today, dates }).map((a) => [a.sourceId, a]),
    )
    // Read once per request, like activity above: the status panel's own choice per source,
    // folded into this same listing so the settings card can show the panel's current state
    // without a second round trip.
    const choices = app.haelan.instance.sourceVisibility.list(personId)
    const items = named.map((source) => {
      // A source with no daily row at all is not left out and not crashed on: it is reported as
      // having never reported, which is a real state - the archive measured had a source row
      // with no rows behind it.
      const seen = activity.get(source.id)
      return {
        ...source,
        lastReportedDate: seen?.lastReportedDate ?? null,
        reportingDates: seen?.reportingDates ?? 0,
        medianGapDays: seen?.medianGapDays ?? null,
        status: seen?.status ?? 'unjudged',
        reportingNow: seen?.reportingNow ?? false,
        continuedElsewhere: seen?.continuedElsewhere ?? false,
        // null means "follow the default", the same meaning absence carries in
        // SourceVisibilityStore itself - never coerced to false, which would read as an explicit
        // hide nobody chose.
        panelChoice: choices.get(source.id) ?? null,
      }
    })
    return sendHashed(reply, request, {
      items,
      groups: groups.map((group) => withActivity(group, { dates, activity, choices, today })),
    })
  })

  app.put<{ Params: SourceParams, Body: AliasBody }>('/p/:personId/sources/:sourceId/alias', async (request, reply) => {
    const { personId, sourceId } = request.params
    const { alias } = request.body ?? {}
    if (typeof alias !== 'string') {
      return reply.code(statusFor('config')).send(errorBody('config', 'config', 'alias must be a string'))
    }
    // Checked here so the answer is not_found rather than the store's ConfigError, and checked
    // against the person from the path, which the plugin's guard has already proved is the
    // caller's own. A source belonging to somebody else reads exactly like one that is not there.
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)

    // A ConfigError from the store (empty, too long, already taken) propagates to registerV1's
    // error handler, which serialises it as a 400 with the store's own message.
    // The name is that of the device or app this source is, so its other sources get it too.
    app.haelan.instance.sourceGroups.setName({ personId, sourceId, name: alias, nowMs: app.haelan.now() })
    return reply.send({ name: currentName(app, personId, sourceId) })
  })

  app.delete<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/alias', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.clearName({ personId, sourceId })
    return reply.send({ name: currentName(app, personId, sourceId) })
  })

  /**
   * The status panel's own switch, per source: show it, hide it, or say nothing and let
   * shownByDefault (packages/core/src/api/statusPanel.ts) decide from the source's own recent
   * activity. A boolean row is a person overriding that default in either direction; DELETE
   * removes the override and goes back to it, the same "absence is the default" shape
   * SourceVisibilityStore documents on itself.
   */
  app.put<{ Params: SourceParams, Body: PanelBody }>('/p/:personId/sources/:sourceId/panel', async (request, reply) => {
    const { personId, sourceId } = request.params
    const { visible } = request.body ?? {}
    if (typeof visible !== 'boolean') {
      return reply.code(statusFor('config')).send(errorBody('config', 'config', 'visible must be true or false'))
    }
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceVisibility.put({ personId, sourceId, visible, nowMs: app.haelan.now() })
    return reply.send({ visible })
  })

  app.delete<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/panel', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceVisibility.clear({ personId, sourceId })
    return reply.send({ visible: null })
  })

  /**
   * What a person says about a group: this source is not one of it, another row is part of it, and
   * one panel choice for all of it. A group is named by any of its sources, because its own key is built from a device's name.
   */
  app.put<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/ungrouped', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.takeOut({ personId, sourceId, nowMs: app.haelan.now() })
    return reply.send({ ungrouped: true })
  })

  app.delete<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/ungrouped', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.putBack({ personId, sourceId })
    return reply.send({ ungrouped: false })
  })

  /** The row `with` is on becomes part of the row in the path, which keeps its name and its place. */
  app.put<{ Params: SourceParams, Body: JoinBody }>('/p/:personId/sources/:sourceId/joined', async (request, reply) => {
    const { personId, sourceId } = request.params
    const { with: joinedId } = request.body ?? {}
    if (typeof joinedId !== 'string') {
      return reply.code(statusFor('config')).send(errorBody('config', 'config', 'with must be a source id'))
    }
    for (const id of [sourceId, joinedId]) {
      if (!getSource(app.haelan.instance.db, personId, id)) return notThere(reply, id)
    }
    app.haelan.instance.sourceGroups.join({ personId, sourceId, joinedId, nowMs: app.haelan.now() })
    return reply.send({ joined: true })
  })

  app.delete<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/joined', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.unjoin({ personId, sourceId })
    return reply.send({ joined: false })
  })

  app.put<{ Params: SourceParams, Body: PanelBody }>('/p/:personId/sources/:sourceId/group-panel', async (request, reply) => {
    const { personId, sourceId } = request.params
    const { visible } = request.body ?? {}
    if (typeof visible !== 'boolean') {
      return reply.code(statusFor('config')).send(errorBody('config', 'config', 'visible must be true or false'))
    }
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.setPanel({ personId, sourceId, visible, nowMs: app.haelan.now(), today: todayOf(app, personId) })
    return reply.send({ visible })
  })

  app.delete<{ Params: SourceParams }>('/p/:personId/sources/:sourceId/group-panel', async (request, reply) => {
    const { personId, sourceId } = request.params
    if (!getSource(app.haelan.instance.db, personId, sourceId)) return notThere(reply, sourceId)
    app.haelan.instance.sourceGroups.setPanel({ personId, sourceId, visible: null, nowMs: app.haelan.now(), today: todayOf(app, personId) })
    return reply.send({ visible: null })
  })

  /**
   * The person's ranking, resolved. apps/web imports only core's browser-safe subpaths, never the
   * root export that pulls better-sqlite3 and drizzle into the browser bundle, and priorityFrom
   * and fallbackOrder both live in the root - so the browser has no way to work out where an
   * unconfigured source would fall. Resolving the fallback placement here, rather than shipping
   * the stored list alone, is the whole reason this route exists instead of a plain read of
   * source_priority.
   *
   * `configured` is answered twice on purpose: once for the list as a whole and once per source.
   * A person needs to see which sources they actually placed versus which are merely sitting
   * where the default put them, because the two behave differently the moment a new source shows
   * up - a placed source keeps its spot, an unplaced one moves.
   */
  app.get<{ Params: PersonParams }>('/p/:personId/source-priority', async (request, reply) => {
    const { personId } = request.params
    return sendHashed(reply, request, priorityBodyFor(app, personId))
  })

  /**
   * The write side of the route above. priorityFrom treats a stored list as a complete statement
   * for its metric: any source the list omits falls to UNRANKED_BASE and loses to every ranked
   * source on every historical day it shares with one. Accepting a partial list here would let a
   * screen that only ever showed the person their current sources silently demote a retired watch
   * below all of them, so a list has to name every source this person has or it is refused. An
   * empty array is the one exception, and it means the opposite of naming none of them: clear the
   * stored list and fall back to the default order, the same state a person who never configured
   * anything is in.
   */
  app.put<{ Params: PersonParams, Body: PriorityBody }>('/p/:personId/source-priority', async (request, reply) => {
    const { personId } = request.params
    const sourceIds = request.body?.sourceIds
    if (!Array.isArray(sourceIds) || !sourceIds.every((id) => typeof id === 'string')) {
      throw new ConfigError('sourceIds must be an array of source ids')
    }
    if (new Set(sourceIds).size !== sourceIds.length) {
      throw new ConfigError('sourceIds must not repeat a source')
    }

    if (sourceIds.length === 0) {
      app.haelan.instance.sourcePriority.clear({ personId, metric: DEFAULT_LIST, nowMs: app.haelan.now() })
    } else {
      const owned = aliases().listNamed(personId).map((source) => source.id)
      const missing = owned.filter((id) => !sourceIds.includes(id))
      if (missing.length > 0) {
        throw new ConfigError(`sourceIds must name every source this person has, missing ${missing.join(', ')}`)
      }
      // put()'s own #assertOwned is what turns a source id belonging to somebody else into a
      // ConfigError, checked once in the store rather than a second time here.
      app.haelan.instance.sourcePriority.put({
        personId, metric: DEFAULT_LIST, sourceIds, nowMs: app.haelan.now(),
      })
    }
    return reply.send(priorityBodyFor(app, personId))
  })
}

/**
 * The body the GET and the PUT above both answer, built once so the two cannot drift: the PUT
 * calls this to read back what it just wrote, the same way `currentName` below lets the alias
 * routes read back what they just wrote. Module scope and taking `app` rather than a closure over
 * `aliases()`, for the same reason `currentName` is written that way: nothing about assembling
 * this body needs registerSourceRoutes's local scope.
 */
function priorityBodyFor(
  app: FastifyInstance, personId: string,
  named: readonly NamedSource[] = app.haelan.instance.sourceAliases.listNamed(personId),
) {
  const stored = app.haelan.instance.sourcePriority.lists(personId)
    .find((list) => list.metric === DEFAULT_LIST)
  const configuredIds = stored?.sourceIds ?? []
  // fallbackOrder wants only id, kind and connector; listNamed's rows carry those plus the display
  // fields the listing already needs, so a caller that has them hands them over instead of reading
  // them again.
  const rest = fallbackOrder(named)
    .filter((id) => !configuredIds.includes(id))
  return {
    configured: stored !== undefined,
    order: [
      ...configuredIds.map((sourceId) => ({ sourceId, configured: true })),
      ...rest.map((sourceId) => ({ sourceId, configured: false })),
    ],
  }
}

/** Today for this person: in the effective zone (the phone's when it leads), as the glance reads it. */
function todayOf(app: FastifyInstance, personId: string): string {
  const person = app.haelan.stores.people.get(personId)
  return localDateInZone(app.haelan.now(), person === null ? 'UTC' : effectiveTimezone(person))
}

/**
 * How a group stands: over all its sources, as if they were one. A day two of them reported on is
 * one day. Once none is live, the verdict is that of the source that reported last.
 */
function withActivity(group: SourceGroup, known: {
  dates: ReadonlyMap<string, readonly string[]>
  activity: ReadonlyMap<string, SourceActivity>
  choices: ReadonlyMap<string, boolean>
  today: string
}) {
  const lastOf = (id: string): string => known.activity.get(id)?.lastReportedDate ?? ''
  const standing = (sourceIds: readonly string[]) => {
    // The highest on a tie, and when none ever reported.
    const latest = sourceIds.reduce((best, id) => (lastOf(id) > lastOf(best) ? id : best))
    return {
      reportingDates: new Set(sourceIds.flatMap((id) => known.dates.get(id) ?? [])).size,
      lastReportedDate: lastOf(latest) || null,
      status: known.activity.get(latest)?.status ?? 'unjudged' as const,
      reportingNow: sourceIds.some((id) => known.activity.get(id)?.reportingNow === true),
    }
  }
  return {
    ...group,
    ...standing(group.sourceIds),
    joined: group.joined.map((part) => ({ ...part, ...standing(part.sourceIds) })),
    panelChoice: rowChoice(group.ownIds, known.choices, (id) => lastOf(id) || null, known.today),
  }
}

function notThere(reply: FastifyReply, sourceId: string): FastifyReply {
  return reply.code(statusFor('not_found')).send(errorBody('not_found', 'no_such_source', `no source ${sourceId}`))
}

/**
 * Read back rather than computed from the request, so the answer is what the next GET will say.
 * A caller that renamed a source gets the resolved name without a second round trip, and one that
 * cleared it gets the provider's name it fell back to.
 */
function currentName(app: FastifyInstance, personId: string, sourceId: string): string {
  const found = app.haelan.instance.sourceAliases.listNamed(personId).find((s) => s.id === sourceId)
  return found?.name ?? sourceId
}
