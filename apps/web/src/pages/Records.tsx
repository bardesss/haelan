import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useSession } from '../auth/session.js'
import { Card } from '../components/Card.js'
import { EmptyState } from '../components/EmptyState.js'
import { ErrorState } from '../components/ErrorState.js'
import { Loading } from '../components/Loading.js'
import { PageHeader } from '../components/PageHeader.js'
import { localToday } from '../controls/range.js'
import { useAllTime } from '../data/useAllTime.js'
import type { AllTime } from '../data/useAllTime.js'
import { formatLocalDateRange, formatNumber } from '../format.js'
import { useTranslation } from '../i18n/index.js'
import { scrollToHashTarget } from '../router.js'
import { useFocusReturn } from './period/useFocusReturn.js'
import { BestDays } from './records/BestDays.js'
import { EddingtonCard } from './records/EddingtonCard.js'
import { Milestones } from './records/Milestones.js'
import { NewestRecord } from './records/NewestRecord.js'
import { SportCard } from './records/SportCard.js'
import type { Opened, OpenedAt } from './records/opened.js'
import { recordKey } from './records/recordsText.js'
import type { ComparedRecord } from './records/recordsText.js'
import { hasPace, sportsOf } from './records/sports.js'

/** The record the server named the newest, from the lists it sent. */
function newestOf({ newest, records, sessionRecords }: AllTime): ComparedRecord | null {
  if (newest === null) return null
  if (newest.of === 'day') {
    const record = records.find(({ metric }) => metric === newest.metric)
    return record === undefined ? null : { of: 'day', record }
  }
  const record = sessionRecords.find(({ category, kind }) => category === newest.category && kind === newest.kind)
  return record === undefined ? null : { of: 'session', record }
}

/** Whether what a panel hangs under is still on the page. */
function stillThere(all: AllTime, { key, at }: NonNullable<Opened>): boolean {
  if (at === 'tile' && (all.records.some((record) => recordKey({ of: 'day', record }) === key)
    || all.totals.some((record) => recordKey({ of: 'period', record }) === key))) return true
  const record = all.sessionRecords.find((each) => recordKey({ of: 'session', record: each }) === key)
  return record !== undefined && (at === 'tile' || hasPace(record.category, all.sessionRecords.filter(({ category }) => category === record.category)))
}

/**
 * What only the whole archive can answer: the best a person has done, each with how it was built up.
 * One read (/all-time), in which the server has decided what is a record, which are new and which is
 * the newest; the page words and draws it.
 *
 * It has no control row, since every figure here ignores the range by definition: a range picker
 * would either lie or do nothing. The line under the title names the days it covers instead. The one
 * coloured card is the newest record. A record opens one panel at a time (RecordPanel), at its tile or
 * under the pace chart.
 */
export function Records() {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const session = useSession()
  const today = localToday(session.data?.effectiveTimezone)
  const { all, isError, error, refetch } = useAllTime()

  const [opened, setOpened] = useState<Opened>(null)
  // For good, or a later read that has the record again would open it by itself.
  if (opened !== null && all !== undefined && !stillThere(all, opened)) setOpened(null)
  const rememberOpener = useFocusReturn(opened?.at === 'chart', false)
  const onOpen = useCallback((key: string, at: OpenedAt) => {
    rememberOpener()
    setOpened({ key, at })
  }, [rememberOpener])
  const onClose = useCallback(() => setOpened(null), [])

  // A workout page links to its sport's card, which is there once the read is. Later reads leave the page where it is.
  const arrived = all !== undefined
  const landed = useRef(false)
  useEffect(() => {
    if (!arrived || landed.current) return
    landed.current = true
    scrollToHashTarget()
  }, [arrived])

  const line = all === undefined || all.span.days === 0 ? undefined : t('records.line', {
    count: all.span.days, range: formatLocalDateRange(all.span.from, all.span.to, language), days: formatNumber(all.span.days, 0, language, ''),
  })
  const page = (cards: ReactNode) => (
    <div className="detail-page">
      <PageHeader title={t('records.title')} line={line} />
      <div className="grid">{cards}</div>
    </div>
  )
  const alone = (body: ReactNode) => page(<Card span={12}>{body}</Card>)

  if (isError) return alone(<ErrorState onRetry={refetch} error={error} />)
  if (all === undefined) return alone(<Loading />)
  if (all.span.days === 0) return alone(<EmptyState title={t('records.empty.title')} detail={t('records.empty.detail')} />)

  const newest = newestOf(all)
  const panels = { from: all.span.from, today, opened, onOpen, onClose }
  // Not before the first day of a thousand steps: "0 days of at least 0,000 steps" is no figure.
  const eddington = all.eddington !== null && all.eddington.e > 0 ? all.eddington : null
  const hasMilestones = all.milestones.length > 0
  return page(
    <>
      {newest !== null && <NewestRecord of={newest} today={today} />}
      {all.records.length > 0 && <BestDays records={all.records} totals={all.totals} {...panels} />}
      {sportsOf(all.sessionRecords).map((sport) => <SportCard key={sport.category} {...sport} {...panels} />)}
      {eddington !== null && <EddingtonCard eddington={eddington} span={hasMilestones ? 6 : 12} />}
      {hasMilestones && <Milestones milestones={all.milestones} span={eddington === null ? 12 : 6} />}
    </>,
  )
}
