import { useMemo, useState } from 'react'
import { Card } from '../../components/Card.js'
import type { Milestone } from '../../data/useAllTime.js'
import { formatLocalDate, formatNumber } from '../../format.js'
import type { Translate } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { ExpandableList } from '../period/ExpandableList.js'

const VISIBLE = 5

/** Whole sentences rather than fragments: Dutch does not order these the way English does. */
function milestoneText({ kind, metric, count, days }: Milestone, language: string, t: Translate): string {
  const grouped = (value: number | undefined) => formatNumber(value ?? null, 0, language, '')
  // "First recorded", as it marks when syncing began rather than anything about the person.
  if (kind === 'first') return t(`records.milestones.first.${metric}`)
  return kind === 'count' ? t(`records.milestones.count.${metric}`, { count, formatted: grouped(count) }) : t('records.milestones.run', { days: grouped(days) })
}

const keyOf = ({ kind, metric, count, days, localDate }: Milestone) => [kind, metric, count ?? days, localDate].join('-')

/** The round numbers and firsts on the way, newest first. */
export function Milestones({ milestones, span }: { milestones: Milestone[], span: 6 | 12 }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const [expanded, setExpanded] = useState(false)
  const newestFirst = useMemo(() => [...milestones].reverse(), [milestones])
  return (
    <Card span={span} label={t('records.milestones.label')}>
      <ExpandableList items={newestFirst} keyOf={keyOf} visible={VISIBLE} expanded={expanded} onToggle={() => setExpanded(!expanded)}
        showAll={(count) => t('records.milestones.showAll', { count })}
        render={(milestone) => (
          <div className="records-milestone">
            <span>{milestoneText(milestone, language, t)}</span>
            <span className="records-milestone-date">{formatLocalDate(milestone.localDate, language)}</span>
          </div>
        )} />
    </Card>
  )
}
