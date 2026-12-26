import { useTranslation } from '../../i18n/index.js'
import { standingShort, verdictTone } from '../../charts/base.js'
import type { ActivityDay } from '../../data/useActivityDay.js'
import { useActivityName } from '../activity/period/labels.js'
import { figureAs, formatFigureValue } from '../detail/figureText.js'

/**
 * Distance, active energy and zone minutes in one row under steps and active minutes, in the Activity
 * page's names and formats. The zone minutes are the three zones together, as that page's own total is.
 *
 * A finished day says beside a figure that it was outside its usual, the dashboard's rule and the
 * night card's form (usualShort). A running day says nothing: it is not over, so not low either. A
 * figure without a value is left out, and the row when none has one.
 */
export function TodayFigures({ day, finished }: { day: ActivityDay | undefined, finished: boolean }) {
  const { t, i18n } = useTranslation()
  const name = useActivityName()
  if (day === undefined) return null
  const zones = day.zoneMinutes
  const minis = [
    ...[day.distance, day.activeEnergy].map((figure) => ({
      figure, value: figure.value,
      note: finished ? standingShort(figure.standing, figure.unit, t) : '',
      tone: verdictTone(figure.judged, figure.standing),
    })),
    {
      figure: figureAs('active_zone_minutes', 'minutes'),
      value: zones === null ? null : zones.fatBurn + zones.cardio + zones.peak, note: '', tone: null,
    },
  ].filter(({ value }) => value !== null)
  if (minis.length === 0) return null
  return (
    <div className="dash-minis dash-today-more">
      {minis.map(({ figure, value, note, tone }) => (
        <span key={figure.metric} className="dash-mini">
          <span className="dash-mini-label">{name(figure.metric)}</span>{' '}
          <b className="dash-mini-value">{formatFigureValue(figure, value, i18n.language, t)}</b>
          {note !== '' && <span className={`dash-mini-note ${tone ?? 'is-out'}`}>{' '}{note}</span>}
        </span>
      ))}
    </div>
  )
}
