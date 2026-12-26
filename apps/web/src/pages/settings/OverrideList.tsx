import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { parseDayMetricTarget, parseSampleTarget, parseSessionTarget } from '@haelan/core/target-key'
import { METRICS } from '@haelan/core/metrics'
import { countsAsWorkout } from '@haelan/core/exercise-category'
import type { Translate } from '../../format.js'
import { formatLocalDate, formatMetricValue, formatNumber } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { useSession } from '../../auth/session.js'
import { apiGet } from '../../api/client.js'
import { queryKeys } from '../../api/queryKeys.js'
import { overridesPath, useRemoveOverride } from '../../data/useAnnotations.js'
import type { OverriddenSession, StoredOverride } from '../../data/useAnnotations.js'
import { metricName } from '../../data/metricName.js'
import { useSourceNames } from '../../data/useSourceNames.js'
import type { SourceNames } from '../../data/useSourceNames.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { EmptyState } from '../../components/EmptyState.js'

interface OverridesResponse { items: StoredOverride[] }

function fetchOverrides(personId: string): Promise<OverridesResponse> {
  return apiGet<OverridesResponse>(overridesPath(personId))
}

// Only reached when a correction's target key fails to parse at all (targetInfo's own catch
// branch below), so METRICS[metric].precision cannot be looked up for it: that row already
// reads "Target could not be read" in its own cell, and this keeps the corrected value beside it
// from also reading as a raw, many-decimal float. Two decimals, not zero: several of the real
// metrics this store can correct (weight, spo2, respiratory_rate) carry a genuine decimal, and
// this function has no way to know from here whether the value it cannot place is one of them.
const UNREADABLE_METRIC_PRECISION = 2

/**
 * Every override this person has ever written, across all three scopes. GET /overrides carries no
 * range at all (overridesPath's own comment on useAnnotations.ts says why: this list wants every
 * correction regardless, not a window of them), so this reads it directly with the same query key
 * useAnnotations' own `overrides` query uses, rather than going through useAnnotations itself,
 * which would bundle the identical request with a notes and an events read scoped to a range this
 * page has no chart to draw and no use for. Sharing the key (queryKeys.resource(personId,
 * 'overrides')) is what matters: useWriteOverride and useRemoveOverride both invalidate on exactly
 * that key regardless of which hook first populated it, the same device useSyncStatus.ts's own
 * dedicated single-resource query uses.
 */
function useOverridesList(): UseQueryResult<OverridesResponse> {
  const session = useSession()
  const personId = session.data?.personId
  return useQuery({
    queryKey: queryKeys.resource(personId ?? '', 'overrides'),
    enabled: personId !== undefined,
    queryFn: () => fetchOverrides(personId!),
  })
}

/** What a row shows in its target and date cells, resolved together because both come off the
 * same row. `ambiguous` marks the two cases target and date alone cannot keep two rows apart: a key
 * that fails to parse and a session that is not stored any more read the same on every such row
 * ("Target could not be read" or "Recording not found", with "Date unknown"), however different
 * their keys are. */
interface TargetInfo {
  target: string
  date: string | null
  ambiguous: boolean
  // The raw metric id, not `target`'s translated display text, so actionText below can look up
  // METRICS[metric].precision for a correction's value. null for the session scope (no metric
  // involved at all) and for a target key that failed to parse: both are
  // real "no metric to consult" states, not a parse this function forgot to attempt.
  metric: string | null
}

/** A sauna or a train journey is an activity and not a workout, as on its own page (workoutText.ts's wordsFor). */
function sessionWord({ kind, exerciseType }: OverriddenSession): 'workout' | 'activity' | 'sleep' | 'ecg' | 'food' {
  if (kind !== 'exercise') return kind
  return countsAsWorkout(exerciseType ?? null) ? 'workout' : 'activity'
}

/** When it began on the clock it was recorded by, wherever the reader is now (formatRecordedClock's rule). */
function recordedStart({ startMs, startOffsetMinutes = 0, localDate }: OverriddenSession, language: string): string {
  if (startMs === undefined) return formatLocalDate(localDate, language)
  return new Date(startMs + startOffsetMinutes * 60_000)
    .toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
}

/**
 * The one place all three scopes are read back, whether a page of this app wrote the row or another
 * caller of `POST /overrides` did. The branch on `item.scope` below is not optional: a day_metric
 * target key parses
 * into a local date and a metric, a sample target key parses into a source, a metric and an
 * instant, and a session target key parses into nothing but a session id, and none of the three
 * shapes can be read with another scope's decoder. Deciding by `item.scope` first, a real column
 * on the row rather than a guess from the key's own shape, is what keeps a parse failure from
 * ever deciding whether the row renders at all: whichever branch runs, a throw here is caught
 * locally and turned into an honest "could not be read" cell, not a blank row and not the raw
 * JSON the key is actually stored as.
 */
function targetInfo(t: Translate, language: string, item: StoredOverride, names: SourceNames): TargetInfo {
  try {
    if (item.scope === 'day_metric') {
      const { localDate, metric } = parseDayMetricTarget(item.targetKey)
      return { target: metricName(t, metric), date: formatLocalDate(localDate, language), ambiguous: false, metric }
    }
    if (item.scope === 'sample') {
      const { source, metric, utcMs } = parseSampleTarget(item.targetKey)
      return {
        // The metric alone until the names are in: nameOf would answer the raw id for that moment.
        target: names.isPending ? metricName(t, metric)
          : t('settings.overrides.target.sample', { metric: metricName(t, metric), source: names.nameOf(source) }),
        date: new Date(utcMs).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }),
        ambiguous: false,
        metric,
      }
    }
    parseSessionTarget(item.targetKey)
    // The key holds only an id, which no reader recognises: what the session was comes beside it.
    if (item.session === undefined) {
      return { target: t('settings.overrides.target.session.gone'), date: null, ambiguous: true, metric: null }
    }
    return {
      target: t(`settings.overrides.target.session.${sessionWord(item.session)}`),
      date: recordedStart(item.session, language), ambiguous: false, metric: null,
    }
  } catch {
    return { target: t('settings.overrides.target.unreadable'), date: null, ambiguous: true, metric: null }
  }
}

function dateText(t: Translate, info: TargetInfo): string {
  return info.date ?? t('settings.overrides.date.unavailable')
}

/** "Exclude", "Correct" or "Marked as complete", plus the value for a correction: a bare "Correct"
 * tells a reader something was changed and not what to.
 *
 * These words are this list's own (`settings.overrides.action.*`), not the annotate panel's
 * (`annotate.actions.*`), even though the panel offers a Correct action too now (sample scope
 * only, off a click on an intraday chart; AnnotatePanel.tsx's own actionsFor has the guard). This
 * list renders a row regardless of which of the two ever wrote it, and reading its label out of
 * the panel's own catalogue would tie its wording to a component this list does not render and a
 * key (`annotate.actions.correct`) that names a UI action, not the fact this row states.
 *
 * A correction is a real row, and a reader who saw it can undo it: `POST /overrides` accepts
 * `sample` with `correct` and a value, OverrideStore.validate permits exactly that combination, and
 * `applyToSamples` rewrites the reading at derivation — and readIntraday applies the same rewrite,
 * so IntradayHeartRate's own point moves rather than drawing a mark; a sample-scope exclusion is
 * what that chart draws a mark for. This list is still where every correction, from that chart or
 * written directly against the API, is seen in one place regardless of source.
 *
 * `metric`, threaded in from the same parse targetInfo already did (TargetInfo.metric), is what
 * lets this reach METRICS[metric].precision the way formatMetricValue expects. It is null exactly
 * when targetInfo's own parse could not name a metric at all (the session scope, or a target key
 * that failed to parse), and this cell has no metric of its own to fall back on in that case --
 * see UNREADABLE_METRIC_PRECISION below for what it prints instead.
 *
 * `METRICS[metric] !== undefined`, not just `metric !== null`: formatMetricValue now throws on an
 * unknown metric id (M3e review: a silently wrong precision on a misspelled id was worse than a
 * loud failure, and every OTHER caller in this app hands it a compile-time literal, on a page its
 * own test file mounts for real, so a bad literal is a red suite rather than a blank page). Note
 * that no test pairs those literals against METRICS the way dashboard-metrics.test.ts does for
 * Dashboard's REQUESTS; the mounting is what catches them. This cell is the one caller that cannot make
 * that promise: `metric` is parsed off a stored override row this app did not necessarily write
 * (OverrideList's own comment above says `POST /overrides` accepts a sample scoped correction from
 * any caller of the HTTP API), and OverrideStore.validate only checks the target key's SHAPE, never
 * that its metric field still names something the catalogue carries. A metric renamed or removed
 * after the override was written, or a bad write from outside this app, must fall back to the same
 * unreadable-precision path the null case already takes, not crash this list the way it would be
 * right for a typo in Recovery.tsx to. */
function actionText(t: Translate, language: string, item: StoredOverride, metric: string | null): string {
  if (item.action === 'correct' && item.correctedValue !== null) {
    const value = metric !== null && METRICS[metric] !== undefined
      ? formatMetricValue(item.correctedValue, metric, language, '')
      : formatNumber(item.correctedValue, UNREADABLE_METRIC_PRECISION, language, '')
    return t('settings.overrides.correctedTo', { value })
  }
  if (item.scope === 'session_strength') return t('settings.overrides.action.strength')
  return t(`settings.overrides.action.${item.action}`)
}

/**
 * Every override for the person, with its scope, target, action, reason and date, and a way to
 * remove one, whichever page or caller of `POST /overrides` wrote it.
 *
 * Removal answers `applied` the same two ways a write does (useRemoveOverride drains the same
 * queue a write does before responding), but this list cannot answer it the way the panel does.
 * AnnotatePanel stays open on its own row and says the numbers have not caught up; there is no
 * row left here to stay open on, because the override really is gone from the store the moment
 * the write commits, whether or not the drain has caught up with it, and useRemoveOverride
 * unconditionally invalidates the overrides resource on success, so the row leaves this list on
 * the next render regardless of `applied`. So the disappearance itself is not the thing to guard;
 * what must not happen silently is the reader concluding removal did nothing because some number
 * elsewhere has not moved, and removing the same row again looking for a second effect that would
 * find nothing there. `removedNotApplied` below renders the same message the panel does, in the
 * same `applied: false` case, as a page level note once the row itself is gone rather than as a
 * form that stays open.
 */
export function OverrideList() {
  const { t, i18n } = useTranslation()
  const query = useOverridesList()
  const names = useSourceNames()
  const removeOverride = useRemoveOverride()
  const items = query.data?.items ?? []
  const removedNotApplied = removeOverride.data?.applied === false

  return (
    <>
      {query.isError ? <ErrorState onRetry={() => void query.refetch()} error={query.error} />
        : query.isPending ? <Loading />
        : items.length === 0 ? (
          <EmptyState title={t('settings.overrides.empty.title')} detail={t('settings.overrides.empty.detail')} />
        ) : (
          // The roles are the ones these elements already have. On a narrow screen app.css lays each row
          // out as a block (.stacked-table), and a browser may stop calling a table one once its
          // display says otherwise; stated, a screen reader hears rows and column names at any width.
          <table className="override-table stacked-table corrections-table" role="table">
            <caption className="sr-only">{t('settings.overrides.title')}</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader" className="correction-scope">{t('settings.overrides.columns.scope')}</th>
                <th scope="col" role="columnheader">{t('settings.overrides.columns.target')}</th>
                <th scope="col" role="columnheader">{t('settings.overrides.columns.action')}</th>
                <th scope="col" role="columnheader">{t('settings.overrides.columns.reason')}</th>
                <th scope="col" role="columnheader">{t('settings.overrides.columns.date')}</th>
                <th scope="col" role="columnheader"><span className="sr-only">{t('settings.overrides.columns.remove')}</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {items.map((item) => {
                const info = targetInfo(t, i18n.language, item, names)
                const date = dateText(t, info)
                const scope = t(`settings.overrides.scope.${item.scope}`)
                const removing = removeOverride.isPending && removeOverride.variables?.overrideId === item.id
                return (
                  <tr key={item.id} role="row">
                    <td role="cell" className="correction-scope">{scope}</td>
                    <td role="cell" className="correction-target">{info.target}</td>
                    <td role="cell" className="correction-action">{actionText(t, i18n.language, item, info.metric)}</td>
                    <td role="cell" className="correction-reason">{item.reason}</td>
                    <td role="cell" className="correction-date">{date}</td>
                    <td role="cell" className="correction-remove">
                      <button type="button" className="button"
                        // id folded in only where target and date cannot tell two rows apart (see
                        // TargetInfo's own comment):
                        // every other row already reads a clean "Remove Steps, Aug 15, 2026" rather
                        // than paying 36 characters of hex on every ordinary row for a collision
                        // only those rows can have.
                        aria-label={info.ambiguous
                          ? t('settings.overrides.removeAriaUnreadable', { target: info.target, date, id: item.id })
                          : t('settings.overrides.removeAria', { target: info.target, date })}
                        disabled={removing}
                        onClick={() => removeOverride.mutate({ overrideId: item.id })}>
                        {removing ? t('settings.overrides.removing') : t('settings.overrides.remove')}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      {removeOverride.isError && <p className="form-error" role="alert">{t('settings.overrides.removeFailed')}</p>}
      {removedNotApplied && (
        <p className="annotate-note" role="status">{t('settings.overrides.removedNotYetApplied')}</p>
      )}
    </>
  )
}
