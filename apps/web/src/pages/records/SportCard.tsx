import { useMemo, useState } from 'react'
import type { ExerciseCategory } from '@haelan/core/exercise-category'
import { PaceByDistance } from '../../charts/PaceByDistance.js'
import { Card } from '../../components/Card.js'
import type { SessionRecordStory } from '../../data/useAllTime.js'
import { useTranslation } from '../../i18n/index.js'
import { useIsPhone } from '../../ui/breakpoint.js'
import { CategoryIcon } from './CategoryIcon.js'
import type { PanelProps } from './opened.js'
import { RecordPanel } from './RecordPanel.js'
import { RecordTiles } from './RecordTiles.js'
import { effortOf, isFastest, rateText, rateValue, recordKey, recordValueText } from './recordsText.js'
import type { AnyRecord } from './recordsText.js'
import { hasPace } from './sports.js'

const PACE_HEIGHT = 210
/** Up to this many records share one row; a phone shows as many before it folds the rest away. */
const ONE_ROW = 4
const PHONE_FIRST = 3

/** A sport's records, and for a run or a ride its fastest times against their distance. */
export function SportCard({ category, records, span, ...panels }: { category: ExerciseCategory, records: SessionRecordStory[], span: 6 | 12 } & PanelProps) {
  const { t } = useTranslation()
  const isPhone = useIsPhone()
  const [expanded, setExpanded] = useState(false)
  const all: AnyRecord[] = records.map((record) => ({ of: 'session', record }))
  const across = { least: span === 6 ? 2 : 3, most: ONE_ROW }
  const pace = hasPace(category, records) && <Pace category={category} records={records} {...panels} />
  const tiles = (some: AnyRecord[]) => <RecordTiles records={some} {...across} {...panels} />
  const folds = all.length > ONE_ROW
  const fastestAt = records.findIndex(({ kind }) => isFastest(kind))
  const split = folds && fastestAt > 0 ? fastestAt : all.length
  return (
    <Card id={category} span={span} label={t(`records.categories.${category}`)} labelIcon={<CategoryIcon category={category} />}>
      {isPhone && folds ? (
        <>
          {tiles(all.slice(0, PHONE_FIRST))}
          {pace}
          {/* Under the chart, so that nothing above it moves. */}
          {expanded && tiles(all.slice(PHONE_FIRST))}
          <button type="button" className="button records-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t('period.list.showFewer') : t('records.showAll', { count: all.length })}
          </button>
        </>
      ) : (
        <>
          {tiles(all.slice(0, split))}
          {tiles(all.slice(split))}
          {pace}
        </>
      )}
    </Card>
  )
}

function Pace({ category, records, today, opened, onOpen, onClose }: { category: ExerciseCategory, records: SessionRecordStory[] } & PanelProps) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const points = useMemo(() => records.flatMap((record) => {
    const effort = effortOf(category, record.kind)
    const of: AnyRecord = { of: 'session', record }
    return effort === null || record.value <= 0 ? [] : [{
      key: recordKey(of), meters: effort.meters, rate: rateValue(category, effort.meters, record.value),
      name: t(`activity.workout.page.efforts.${effort.key}`), time: recordValueText(of, record.value, { t, language, today }),
    }]
  }), [records, category, t, language, today])
  const open = opened?.at === 'chart' ? records.find((record) => recordKey({ of: 'session', record }) === opened.key) : undefined
  const faster = category === 'ride' ? 'higher' : 'lower'
  const label = t('records.pace.label')
  return (
    <div className="records-pace">
      <h3 className="label">{label}</h3>
      <div className="period-hero-strip">
        <PaceByDistance points={points} faster={faster} format={(rate) => rateText(category, rate, language, t) ?? ''} label={label}
          height={PACE_HEIGHT} onOpen={(key) => onOpen(key, 'chart')} />
        <p className="dash-caption">{t(faster === 'lower' ? 'records.pace.caption' : 'records.pace.captionSpeed')}</p>
        {open !== undefined && (
          <div className="period-hero-panel"><RecordPanel key={opened?.key} of={{ of: 'session', record: open }} today={today} onClose={onClose} /></div>
        )}
      </div>
    </div>
  )
}
