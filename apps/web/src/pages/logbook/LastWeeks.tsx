import { useId, useState } from 'react'
import type { MouseEvent } from 'react'
import type { LogbookOverview } from '@haelan/core/logbook'
import { useTranslation } from '../../i18n/index.js'
import { moveAlongKeys } from '../../charts/chartKeys.js'
import { Card } from '../../components/Card.js'
import { EmptyState } from '../../components/EmptyState.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Loading } from '../../components/Loading.js'
import { MOOD_LABELS } from '../../components/logPanel/MoodFaces.js'
import { kindLabel } from '../../data/eventKinds.js'
import type { Logbook } from '../../data/useLogbook.js'
import { formatShortDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { Marked } from './Marked.js'
import { openDayOf } from './logbookText.js'

/** How many rows show before "Show all". */
const FEW_ROWS = 8
/** Where the mood line runs in its row: Great this far from the top, Bad this far from the bottom. */
const MOOD_EDGE = 15

type Row = LogbookOverview['rows'][number]

function sentences({ mood, logged, today }: LogbookOverview, language: string, t: Translate): string {
  return [
    ...(mood === null ? [] : [t('logbook.weeks.mood', { mood: t(MOOD_LABELS[mood.score - 1]!), days: mood.days, of: mood.of })]),
    logged.since !== null ? t('logbook.weeks.loggedSince', { now: logged.now, count: logged.of, date: formatShortDate(logged.since, today, language) })
      : logged.before !== null ? t('logbook.weeks.loggedBefore', { now: logged.now, of: logged.of, before: logged.before })
        : t('logbook.weeks.logged', { now: logged.now, of: logged.of }),
  ].join(' ')
}

/**
 * The last 28 days in one drawing: how each felt, and a row per kind of event. A day is a column all
 * the way down, and a press on it opens that day.
 *
 * Drawn by hand: everything in it is a dot or a line at a share of the width, so it needs no
 * measuring. The names and counts are text beside it, which on a phone goes above each row. A screen
 * reader gets that text, and the picture by its name and its table: what is inside a picture is not read.
 */
function Drawing({ overview, rows, onOpenDay }: { overview: LogbookOverview, rows: readonly Row[], onOpenDay: (day: string) => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isPhone = useIsPhone()
  const tableId = useId()
  const { days, spans, today } = overview
  const column = 100 / days.length
  const middle = (index: number) => `${(index + 0.5) * column}%`
  const heightOf = (mood: number) => MOOD_EDGE + (5 - mood) / 4 * (100 - 2 * MOOD_EDGE)
  const hasMoods = days.some((day) => day.mood !== null)

  // The day the keyboard stands on or the pointer is over. The last one pressed keeps the Tab stop,
  // which is where the focus comes back to from the window it opened.
  const [stoodOn, setStoodOn] = useState(today)
  const [shown, setShown] = useState<string | null>(null)
  const stop = days.some((day) => day.localDate === stoodOn) ? stoodOn : today
  function openDay(day: string) {
    setStoodOn(day)
    onOpenDay(openDayOf(overview, day))
  }
  const dayAt = (event: MouseEvent<HTMLElement>): string | null => {
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width === 0) return null
    const index = Math.floor((event.clientX - box.left) / box.width * days.length)
    return days[Math.min(Math.max(index, 0), days.length - 1)]!.localDate
  }

  const moodText = (mood: number | null) => mood === null ? t('logbook.weeks.noMood') : t(MOOD_LABELS[mood - 1]!)
  const eventsOf = (day: LogbookOverview['days'][number]) => [
    ...day.events.map(({ kind, count }) => count > 1 ? t('sleep.night.day.chipCount', { kind: kindLabel(t, kind), count }) : kindLabel(t, kind)),
    ...spans.filter((span) => span.from <= day.localDate && day.localDate <= span.to).map((span) => kindLabel(t, span.kind)),
  ].join(', ')

  // A day with only a note is logged all the same.
  const nothingOf = (day: LogbookOverview['days'][number]) =>
    day.mood === null && day.logged ? t('logPanel.note.label') : t('logbook.weeks.nothing')

  const path = days.map(({ mood }, i) =>
    mood === null ? '' : `${i > 0 && days[i - 1]!.mood !== null ? 'L' : 'M'}${i + 0.5} ${heightOf(mood)}`).join('')

  return (
    <div className="logbook-chart">
      <div>
        <div role="img" aria-label={t('logbook.weeks.title')} aria-describedby={tableId}>
          <svg className="logbook-columns" width="100%" height="100%" aria-hidden="true">
            {days.map(({ localDate }, i) => {
              const isWeekend = [0, 6].includes(new Date(`${localDate}T00:00:00Z`).getUTCDay())
              if (localDate !== shown && !isWeekend) return null
              return <rect key={localDate} className={localDate === shown ? 'is-shown' : undefined} x={`${i * column}%`} width={`${column}%`} y="0" height="100%" />
            })}
          </svg>
        </div>
        {hasMoods && (
          <div className="logbook-mood">
            <span className="logbook-row-name">{t('logbook.weeks.felt')}</span>
            <svg className="logbook-strip" width="100%" height="100%" aria-hidden="true">
              <svg width="100%" height="100%" viewBox={`0 0 ${days.length} 100`} preserveAspectRatio="none"><path d={path} /></svg>
              {days.map(({ localDate, mood }, i) => mood !== null && (
                <circle key={localDate} cx={middle(i)} cy={`${heightOf(mood)}%`} r={isPhone ? 3.5 : 4.5} />
              ))}
            </svg>
            {(isPhone ? [5, 1] : [5, 3, 1]).map((mood) => (
              <span key={mood} className="logbook-mood-word" aria-hidden="true" style={{ top: `${heightOf(mood)}%` }}>{t(MOOD_LABELS[mood - 1]!)}</span>
            ))}
          </div>
        )}
        {rows.map((row) => (
          <div key={row.kind} className="logbook-row">
            <span className="logbook-row-name" title={kindLabel(t, row.kind)}>{kindLabel(t, row.kind)}</span>
            <svg className="logbook-strip" width="100%" height="100%" aria-hidden="true">
              {spans.filter((span) => span.kind === row.kind).map((span) => {
                const first = days.findIndex((day) => day.localDate === span.from)
                const last = days.findIndex((day) => day.localDate === span.to)
                return <line key={span.id} x1={span.startedOn < span.from ? '0%' : middle(first)} x2={middle(last)} y1="50%" y2="50%" />
              })}
              {days.map(({ localDate, events }, i) => {
                const count = events.find((event) => event.kind === row.kind)?.count ?? 0
                const many = count > 1
                return count > 0 && <circle key={localDate} cx={middle(i)} cy="50%" r={isPhone ? many ? 5 : 3.5 : many ? 7 : 4.5} />
              })}
            </svg>
            <span className="logbook-row-count">
              {row.since !== null
                ? <b>{t('logbook.weeks.since', { date: formatShortDate(row.since, today, language) })}</b>
                : isPhone
                  ? <><b>{row.now}</b>{row.before !== null && ` · ${t('logbook.weeks.beforeShort', { before: row.before })}`}</>
                  : <><b>{t('logbook.weeks.times', { count: row.now })}</b>{row.before !== null && `, ${t('logbook.weeks.beforeThat', { before: row.before })}`}</>}
            </span>
          </div>
        ))}
        <svg className="logbook-axis" width="100%" aria-hidden="true">
          {days.map(({ localDate }, i) => {
            // Mondays, or the one day pointed at. At either end the date leans inward, to stay in the drawing.
            const isMonday = new Date(`${localDate}T00:00:00Z`).getUTCDay() === 1
            if (shown === null ? !isMonday : localDate !== shown) return null
            const anchor = i < 2 ? 'start' : i > days.length - 3 ? 'end' : 'middle'
            return (
              <text key={localDate} x={anchor === 'start' ? `${i * column}%` : anchor === 'end' ? `${(i + 1) * column}%` : middle(i)} y="15" textAnchor={anchor}>
                {formatShortDate(localDate, today, language)}
              </text>
            )
          })}
        </svg>
      </div>
      <div className="logbook-plot"
        onClick={(event) => {
          // A press with the keyboard comes from its button, which opens the day itself.
          const day = event.target === event.currentTarget ? dayAt(event) : null
          if (day !== null) openDay(day)
        }}
        onPointerMove={(event) => { if (event.pointerType === 'mouse') setShown(dayAt(event)) }}
        onPointerLeave={() => setShown(null)}>
        <div role="group" className="chart-keys" aria-label={t('logbook.weeks.title')}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setShown(null) }}>
          {days.map((day) => (
            <button key={day.localDate} type="button" tabIndex={day.localDate === stop ? 0 : -1}
              aria-label={t('logbook.weeks.day', {
                day: formatLongDate(day.localDate, language),
                what: [...(day.mood === null ? [] : [moodText(day.mood)]), eventsOf(day)].filter((text) => text !== '').join(', ')
                  || nothingOf(day),
              })}
              onKeyDown={moveAlongKeys} onFocus={() => { setStoodOn(day.localDate); setShown(day.localDate) }}
              onClick={() => openDay(day.localDate)} />
          ))}
        </div>
      </div>
      {/* In a wrapper, which is what really keeps a hidden table from widening the page (ChartFigure). */}
      <div id={tableId} className="sr-only">
        <table className="sr-only">
          <caption>{t('logbook.weeks.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('charts.columns.date')}</th>
              <th scope="col">{t('logbook.weeks.felt')}</th>
              <th scope="col">{t('logbook.weeks.what')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.localDate}>
                <th scope="row">{formatLongDate(day.localDate, language)}</th>
                <td>{moodText(day.mood)}</td>
                <td>{eventsOf(day) || nothingOf(day)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** The Logbook's second card: the last 4 weeks in two sentences and one drawing. */
export function LastWeeks({ read, onOpenDay }: { read: Logbook['overview'], onOpenDay: (day: string) => void }) {
  const { t, i18n } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const title = t('logbook.weeks.title')
  const overview = read.data
  if (overview === undefined) {
    return (
      <Card span={12} label={title}>
        {read.isError ? <ErrorState onRetry={() => { void read.refetch() }} error={read.error} /> : <Loading />}
      </Card>
    )
  }
  const { days, rows, spans, logged, loggedDays } = overview

  if (loggedDays === 0) {
    return <Card span={12} label={title}><EmptyState title={t('logbook.weeks.emptyTitle')} detail={t('logbook.weeks.emptyDetail')} /></Card>
  }
  // A trip that began earlier and reaches into these weeks is enough to draw them.
  if (logged.now === 0 && spans.length === 0) {
    return <Card span={12} label={title}><p className="empty">{t('logbook.weeks.quiet')}</p></Card>
  }
  const visible = showsAll ? rows : rows.slice(0, FEW_ROWS)
  const legend = [
    t('logbook.weeks.legend.column'),
    ...(days.some((day) => day.events.some((event) => event.count > 1)) ? [t('logbook.weeks.legend.big')] : []),
    ...(rows.some((row) => row.before !== null) ? [t('logbook.weeks.legend.before')] : []),
  ].join(' · ')

  return (
    <Card span={12} label={title}>
      <p className="logbook-lead"><Marked text={sentences(overview, i18n.language, t)} /></p>
      {(rows.length > 0 || days.some((day) => day.mood !== null)) && (
        <>
          <Drawing overview={overview} rows={visible} onOpenDay={onOpenDay} />
          {rows.length > FEW_ROWS && (
            <button type="button" className="button logbook-show-all" aria-expanded={showsAll} onClick={() => setShowsAll((current) => !current)}>
              {showsAll ? t('period.list.showFewer') : t('period.list.showAll', { count: rows.length })}
            </button>
          )}
          <p className="dash-caption logbook-caption"><span>{legend}</span><i>{t('logbook.weeks.tap')}</i></p>
        </>
      )}
    </Card>
  )
}
