import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MAX_SEARCH_LENGTH } from '@haelan/core/logbook'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { ErrorState } from '../../components/ErrorState.js'
import { Icon } from '../../components/icons.js'
import { Loading } from '../../components/Loading.js'
import { useLogbookDays } from '../../data/useLogbook.js'
import { DayBlock } from './DayBlock.js'
import { matchingKinds } from './logbookText.js'

/** How long to wait after the last letter before searching. */
const SEARCH_MS = 300

/**
 * The Logbook's third card: every logged day, newest first, and a search over all of them.
 *
 * `openDay` is the day in the window, which the page holds: a day whose last entry goes leaves this
 * list, and must not take the window with it. `hasNothing` is true once the overview knows that
 * nothing was ever logged.
 */
export function AllDays({ today, named, hasNothing, openDay, onOpenDay }: {
  today: string
  named: boolean
  hasNothing: boolean
  openDay: string | null
  onOpenDay: (day: string) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const wanted = text.trim()
    if (wanted === query) return
    const timer = setTimeout(() => setQuery(wanted), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [text, query])

  const list = useLogbookDays(query, matchingKinds(t, query))
  const days = list.data?.pages.flatMap((page) => page.days)
  // The search the days on screen are the answer to: an earlier one while the next is on its way.
  const answered = useRef('')
  if (list.data !== undefined && !list.isPlaceholderData) answered.current = query
  const shownQuery = answered.current
  const found = list.data?.pages[0]?.found ?? null

  const field = useRef<HTMLInputElement>(null)
  const items = useRef<HTMLUListElement>(null)
  const editOf = (index: number) => items.current?.querySelectorAll<HTMLElement>('.logbook-day-ways button')[index]

  // Showing the last days takes the button away, and the focus with it: that goes to the first new day.
  const firstNew = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (firstNew.current === null || days === undefined || days.length <= firstNew.current) return
    const active = document.activeElement
    if (active === null || active === document.body) editOf(firstNew.current)?.focus({ preventScroll: true })
    firstNew.current = null
  })

  // A day emptied in the window goes from the list, before the window closes or just after. The focus
  // then belongs on the day that took its place, where the window's own way back finds only the list.
  const editing = useRef<string | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    const justClosed = wasOpen.current && openDay === null
    wasOpen.current = openDay !== null
    const from = editing.current
    if (from === null || openDay !== null || days === undefined || days.some((day) => day.localDate === from)) return
    editing.current = null
    const active = document.activeElement
    const isLost = active === null || active === document.body || (justClosed && items.current?.contains(active) === true)
    if (!isLost) return
    const next = days.findIndex((day) => day.localDate < from)
    const target = editOf(next === -1 ? days.length - 1 : next) ?? field.current
    target?.focus({ preventScroll: true })
  })

  // Nothing to list and nothing to look for: the card above already says so.
  if (query === '' && text === '' && (days === undefined ? hasNothing && !list.isError : days.length === 0)) return null

  return (
    <Card span={12}>
      <div className="logbook-all-head">
        <h2 className="label">{t('logbook.all.title')}</h2>
        <div className="logbook-search">
          <Icon name="search" />
          <input ref={field} type="search" className="input" value={text} maxLength={MAX_SEARCH_LENGTH}
            placeholder={t('logbook.all.search')} aria-label={t('logbook.all.search')} onChange={(event) => setText(event.target.value)} />
          {text !== '' && (
            <button type="button" className="icon-button" aria-label={t('logbook.all.clear')}
              onClick={() => { setText(''); setQuery(''); field.current?.focus() }}><Icon name="close" /></button>
          )}
        </div>
      </div>
      <p className="logbook-found" role="status">
        {found === null || shownQuery === '' ? ''
          : found === 0 ? t('logbook.all.none', { query: shownQuery }) : t('logbook.all.found', { count: found })}
      </p>
      {days === undefined
        ? list.isError ? <ErrorState onRetry={() => { void list.refetch() }} error={list.error} /> : <Loading />
        : (
          <ul className="logbook-list" ref={items}>
            {days.map((day) => (
              <DayBlock key={day.localDate} day={day} today={today} named={named} query={shownQuery}
                onEdit={() => { editing.current = day.localDate; onOpenDay(day.localDate) }} />
            ))}
          </ul>
        )}
      {list.isFetchNextPageError && <p className="form-error" role="alert">{t('errorState.title')}</p>}
      {days !== undefined && list.hasNextPage && (
        <button type="button" className="button logbook-older" aria-disabled={list.isFetchingNextPage ? true : undefined}
          onClick={() => {
            if (list.isFetchingNextPage) return
            firstNew.current = days.length
            void list.fetchNextPage()
          }}>{t('logbook.all.older')}</button>
      )}
    </Card>
  )
}
