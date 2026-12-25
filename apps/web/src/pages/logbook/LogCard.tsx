import { useRef, useState } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Icon } from '../../components/icons.js'
import { Loading } from '../../components/Loading.js'
import { LogBody } from '../../components/logPanel/LogBody.js'
import { MoodGlyph } from '../../components/logPanel/MoodFaces.js'
import { isRealDate } from '../../controls/range.js'
import type { Logbook } from '../../data/useLogbook.js'
import { useDayLog } from '../../data/useQuickLog.js'
import { formatShortDate } from '../../format.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { yesterdayOf } from '../dashboard/glanceText.js'
import { dayWithMood, daysUpTo, weekdayOf } from './logbookText.js'

// The date field reports a year as it is typed, so "2" is the year 2 for a moment.
const EARLIEST = '2000-01-01'

// Looked up rather than assembled, so css-classes.test.ts reads the names as written.
const FIELD_CLASS = { hidden: 'input logbook-date', shown: 'input logbook-date is-shown' } as const

/** The face of a day, or a dashed circle for one without a mood. */
function DayMood({ mood }: { mood: number | null }) {
  if (mood !== null) return <MoodGlyph score={mood} />
  return (
    <svg className="logbook-no-mood" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 4" aria-hidden="true">
      <circle cx="16" cy="16" r="13" />
    </svg>
  )
}

/**
 * The Logbook's first card: the last few days with their moods, a way to an earlier one, and the log
 * form for the day chosen.
 *
 * `picked` is null for today rather than its date, so an open page moves on by itself at midnight
 * while a day that was picked stays. `days` is null without the overview: the form works all the same.
 */
export function LogCard({ today, named, days }: {
  today: string
  named: boolean
  days: NonNullable<Logbook['overview']['data']>['days'] | null
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const isPhone = useIsPhone()
  const [picked, setPicked] = useState<string | null>(null)
  const day = picked ?? today
  const log = useDayLog(day)
  const strip = daysUpTo(today, isPhone ? 5 : 7)
  // A day outside the strip takes the place of "Earlier".
  const earlier = strip.includes(day) ? null : day

  // The form's own answer first: it reaches back further than the overview does.
  const moodOf = (of: string) => of === day && log.data !== undefined ? log.data.mood
    : days?.find((one) => one.localDate === of)?.mood ?? null
  const wordOf = (of: string) => named && of === today ? t('logbook.days.today')
    : named && !isPhone && of === yesterdayOf(today) ? t('logbook.days.yesterday')
      : weekdayOf(of, language)
  const choose = (of: string) => setPicked(of === today ? null : of)

  const field = useRef<HTMLInputElement>(null)
  // Whether the date field is on screen, for a browser that cannot open its calendar from a button.
  const [typing, setTyping] = useState(false)
  function openField() {
    const input = field.current
    if (input === null) return
    input.value = day
    try {
      input.showPicker()
    } catch {
      setTyping(true)
      input.focus()
    }
  }

  return (
    <Card span={12}>
      <div className="logbook-log">
        <div className="logbook-days" role="group" aria-label={t('logbook.days.label')}>
          {strip.map((of) => (
            <button key={of} type="button" className="logbook-day-pick" aria-pressed={of === day}
              aria-label={dayWithMood(of, today, moodOf(of), language, t)} onClick={() => choose(of)}>
              <span>{wordOf(of)}</span>
              <DayMood mood={moodOf(of)} />
              <small>{Number(of.slice(8))}</small>
            </button>
          ))}
          <div className="logbook-earlier">
            <button type="button" className="logbook-day-pick" aria-pressed={earlier === null ? undefined : true}
              aria-label={earlier === null ? t('logbook.days.pick') : dayWithMood(earlier, today, moodOf(earlier), language, t)}
              onClick={openField}>
              <span>{earlier === null ? t('logbook.days.earlier') : weekdayOf(earlier, language)}</span>
              {earlier === null ? <Icon name="calendar" /> : <DayMood mood={moodOf(earlier)} />}
              <small>{earlier === null ? '\u00a0' : formatShortDate(earlier, today, language)}</small>
            </button>
            <input ref={field} type="date" className={typing ? FIELD_CLASS.shown : FIELD_CLASS.hidden} tabIndex={-1}
              aria-label={t('logbook.days.pick')} min={EARLIEST} max={today} onBlur={() => setTyping(false)}
              onChange={(event) => {
                const value = event.target.value
                if (isRealDate(value) && value >= EARLIEST && value <= today) choose(value)
              }} />
          </div>
        </div>
        <div className="logbook-form">
          {log.data !== undefined
            // Keyed on the day, as in LogPanel: a half-typed note is saved to the day it was typed on.
            ? <LogBody key={day} day={day} today={today} named={named} log={log.data} wide />
            : log.isError ? <ErrorState onRetry={() => { void log.refetch() }} error={log.error} /> : <Loading />}
        </div>
      </div>
    </Card>
  )
}
