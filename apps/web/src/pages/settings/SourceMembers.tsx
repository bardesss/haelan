import { useEffect, useRef, useState } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { formatLocalDate } from '../../format.js'
import type { Translate } from '../../format.js'
import { sourceLabel } from '../../data/useSourceNames.js'
import type { NamedSourceWithActivity, SourceActivityFields } from '../../data/useSourceNames.js'
import { MIN_REPORTING_DATES } from '@haelan/core/source-cadence'

/** More than these and the rest waits behind a button: one phone can have a code per month. */
const SHOWN = 5

/** The sources of one device or app, the latest first, each with a way out of the group. */
export function SourceMembers({ members, today, busy, refused, onTakeOut }: {
  members: readonly NamedSourceWithActivity[]
  today: string
  busy: boolean
  /** The source that could not be taken out. */
  refused: string | null
  onTakeOut: (source: NamedSourceWithActivity, name: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [all, setAll] = useState(false)
  const pressed = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  // Show all goes once it was pressed, and the focus with it.
  useEffect(() => {
    if (all && pressed.current) list.current?.querySelectorAll('button')[SHOWN]?.focus()
    pressed.current = false
  }, [all])

  const latest = [...members].sort((a, b) => (b.lastReportedDate ?? '').localeCompare(a.lastReportedDate ?? ''))
  return (
    <div className="source-members">
      <p className="label">{t('settings.sourceNames.members', { count: members.length })}</p>
      <p className="field-hint">{t('settings.sourceNames.membersHint')}</p>
      <ul ref={list}>
        {(all ? latest : latest.slice(0, SHOWN)).map((source) => {
          const name = sourceLabel(source, t, i18n.language, today)
          return (
            <li key={source.id} className="source-member">
              <div>
                <p className="source-member-name">{name}</p>
                <p className="source-member-stands">{howItStands(source, t, i18n.language, today)}</p>
                <SourceDetail source={source} />
                {refused === source.id && <p className="field-error" role="alert">{t('settings.sourceNames.saveFailed')}</p>}
              </div>
              <button type="button" className="button" aria-disabled={busy || undefined}
                aria-label={t('settings.sourceNames.takeOutLabel', { source: name })} onClick={() => onTakeOut(source, name)}>
                {t('settings.sourceNames.takeOut')}
              </button>
            </li>
          )
        })}
      </ul>
      {!all && members.length > SHOWN && (
        <button type="button" className="button" onClick={() => { pressed.current = true; setAll(true) }}>
          {t('settings.sourceNames.showAll', { count: members.length })}
        </button>
      )}
    </div>
  )
}

/** The provider's own name and the id. In full and selectable: deep links carry the id. */
export function SourceDetail({ source }: { source: NamedSourceWithActivity }) {
  return <p className="source-name-detail">{`${source.displayName === '' ? source.id : source.displayName} - ${source.id}`}</p>
}

/**
 * How many days it reported, and when last. The days are what tells two sources with the same name
 * apart: six phones of one household all reported yesterday, one of them for a year.
 *
 * `stale` is a verdict and `unjudged` the lack of one, which has two causes: too little history to
 * know how often it reports, or a source that only sent food and drinks, where somebody stopped
 * logging and nothing broke (query/sourceActivity.ts).
 */
export function howItStands(
  source: Pick<SourceActivityFields, 'lastReportedDate' | 'reportingDates' | 'reportingNow' | 'status'>,
  t: Translate, language: string, today: string,
): string {
  if (source.lastReportedDate === null) return t('settings.sourceNames.neverReported')
  const days = t('settings.sourceNames.volume', { count: source.reportingDates })
  if (source.reportingNow) {
    const ago = Math.max(0, Math.round((Date.parse(today) - Date.parse(source.lastReportedDate)) / 86_400_000))
    const when = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-ago, 'day')
    return `${days} · ${t('settings.sourceNames.last', { when })}`
  }
  const since = { date: formatLocalDate(source.lastReportedDate, language) }
  if (source.status === 'stale') return `${days} · ${t('settings.sourceNames.stopped', since)}`
  return `${days} · ${source.reportingDates >= MIN_REPORTING_DATES
    ? t('settings.sourceNames.notLogged', since)
    : t('settings.sourceNames.unjudged', since)}`
}
