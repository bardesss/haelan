import type { LogbookDay } from '@haelan/core/logbook'
import { useTranslation } from '../../i18n/index.js'
import { eventDetails } from '../../components/logPanel/eventText.js'
import { MOOD_LABELS, MoodGlyph } from '../../components/logPanel/MoodFaces.js'
import { kindLabel } from '../../data/eventKinds.js'
import { formatShortDate } from '../../format.js'
import { Link } from '../../router.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { marked, weekdayOf } from './logbookText.js'

/** Text with the words a search found in it marked. */
function Found({ text, query }: { text: string, query: string }) {
  return <>{marked(text, query).map((part, i) => part.hit ? <mark key={i}>{part.text}</mark> : part.text)}</>
}

/** One logged day in the list: when, how it felt, what happened, its note, and the ways into it. */
export function DayBlock({ day, today, named, query, onEdit }: {
  day: LogbookDay
  today: string
  named: boolean
  query: string
  onEdit: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { localDate, mood, note, events, counts } = day
  const isToday = localDate === today
  const date = formatLongDate(localDate, language, today)
  return (
    <li className="logbook-day" data-day={localDate}>
      <h3 className="logbook-day-date">
        <b>{named && isToday ? t('logbook.days.today') : weekdayOf(localDate, language)}</b>{' '}
        <span>{formatShortDate(localDate, today, language)}</span>
      </h3>
      <div className="logbook-day-mood">
        {mood !== null && <><MoodGlyph score={mood} /><span>{t(MOOD_LABELS[mood - 1]!)}</span></>}
      </div>
      <div className="logbook-day-body">
        {counts.length > 0 && (
          <ul className="day-log-chips">
            {counts.map(({ kind, count }) => (
              <li key={kind} className="day-log-chip"><Found text={kindLabel(t, kind)} query={query} />{count > 1 && ` ×${count}`}</li>
            ))}
          </ul>
        )}
        {events.map((event) => {
          // Its own note comes last in the details, and is the only one of them a search looks in.
          const details = eventDetails(event, language, t)
          if (details.length === 0) return null
          const own = event.note === null ? null : details.pop()!
          return (
            <p key={event.id} className="logbook-day-event">
              {kindLabel(t, event.kind)}: {details.join(', ')}{details.length > 0 && own !== null && ', '}
              {own !== null && <Found text={own} query={query} />}
            </p>
          )
        })}
        {note !== null && <p className="logbook-day-note"><Found text={note} query={query} /></p>}
      </div>
      <div className="logbook-day-ways">
        <button type="button" className="log-link" aria-label={`${t('logbook.all.edit')}, ${date}`} onClick={onEdit}>{t('logbook.all.edit')}</button>
        {day.dashboard && (
          <Link to={isToday ? '/' : `/?day=${localDate}`} className="log-link" aria-label={`${t('logbook.all.view')}, ${date}`}>{t('logbook.all.view')}</Link>
        )}
      </div>
    </li>
  )
}
