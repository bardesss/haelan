import { useTranslation } from '../../i18n/index.js'
import { Icon } from '../icons.js'
import type { StoredEvent } from '../../data/useAnnotations.js'
import { kindLabel } from '../../data/eventKinds.js'
import { eventClock, eventDetails } from './eventText.js'

/**
 * A day's events, one by one: the time, the name, what else it holds, and × to remove it. The list
 * alone, in the order given: the caller removes, and offers the way back.
 */
export function DayEvents({ events, onRemove }: {
  events: readonly StoredEvent[]
  onRemove: (event: StoredEvent) => void
}) {
  const { t, i18n } = useTranslation()
  if (events.length === 0) return null
  return (
    <ul className="log-events">
      {events.map((event) => {
        const time = eventClock(event)
        const kind = kindLabel(t, event.kind)
        return (
          <li key={event.id} className="log-event">
            <span className="log-event-text">
              <span className="log-event-time">{time}</span> {[kind, ...eventDetails(event, i18n.language, t)].join(', ')}
            </span>
            <button type="button" className="log-event-remove"
              aria-label={t('logPanel.events.remove', { kind, time })} onClick={() => onRemove(event)}
              // A held Enter would press the × of each next row as the focus reaches it.
              onKeyDown={(press) => { if (press.repeat) press.preventDefault() }}>
              <Icon name="close" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
