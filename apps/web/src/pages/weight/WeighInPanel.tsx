import { useState } from 'react'
import { dayMetricTarget } from '@haelan/core/target-key'
import { useTranslation } from '../../i18n/index.js'
import { dashboardLink } from '../../controls/deepLink.js'
import type { BodyMetric, WeightReading } from '../../data/periodTypes.js'
import { kg } from '../../format.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { EntryLine, Line } from '../period/EntryLine.js'
import type { Entry } from '../period/EntryLine.js'
import { PointPanel } from '../period/PointPanel.js'
import type { Corrections } from '../period/useCorrections.js'
import type { PutBackState } from '../period/usePutBack.js'
import { bodyValue } from './weightText.js'

/**
 * One weigh-in's panel, the same from its circle and from its row: what the scale read that day, the
 * day on the dashboard, and excluding it, or its body fat alone, or putting either back.
 */
export function WeighInPanel({ reading, labelOf, corrections, putBackState, onPutBack, onAnnotate, onClose }: {
  reading: WeightReading
  labelOf: (metric: BodyMetric) => string
  /** Of the body fat, held by the page. */
  corrections: Corrections
  putBackState: PutBackState
  onPutBack: () => void
  onAnnotate: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { localDate, weight, bodyFat, excludedBy, bodyFatExcludedBy } = reading
  const isExcluded = excludedBy !== null
  const [isOpen, setIsOpen] = useState(false)
  const fatName = labelOf('body_fat')
  const target = { scope: 'day_metric' as const, targetKey: dayMetricTarget({ localDate, metric: 'body_fat' }) }
  // Body fat without a weight, or on an excluded weigh-in, is no entry of its own.
  const fat: Entry | null = isExcluded || weight === null || (bodyFat === null && bodyFatExcludedBy === null) ? null : {
    target, name: fatName, amount: bodyFat === null ? null : bodyValue('percent', bodyFat, language, t),
    reason: t('weight.period.panel.excludeFatReason', { name: fatName }), excludedBy: bodyFatExcludedBy,
  }
  const fatState = fat === null ? null : corrections.stateOf(target.targetKey, bodyFatExcludedBy)
  return (
    <PointPanel title={formatLongDate(localDate, language)}
      subtitle={isExcluded ? t('weight.period.panel.excluded') : null}
      rows={fat !== null ? [] : [
        ...(weight === null ? [] : [{ label: labelOf('weight'), value: kg(weight, language) }]),
        ...(bodyFat === null ? [] : [{ label: labelOf('body_fat'), value: bodyValue('percent', bodyFat, language, t) }]),
      ]}
      open={{ to: dashboardLink(localDate), text: t('weight.period.panel.openDay') }}
      onAnnotate={isExcluded ? null : onAnnotate} annotateText={t('weight.period.panel.annotate')}
      onPutBack={isExcluded && putBackState !== 'waiting' ? onPutBack : undefined} busy={putBackState === 'saving'}
      notice={putBackState === 'failed' ? { kind: 'error', text: t('weight.period.panel.putBackFailed') }
        : putBackState === 'waiting' ? { kind: 'status', text: t('weight.period.panel.putBackWaiting') }
          : fatState === 'failed' ? { kind: 'error', text: t('annotate.saveFailed') }
            : fatState === 'changed' ? { kind: 'error', text: t('annotate.changedElsewhere') }
              : fatState === 'waiting' ? { kind: 'status', text: t('nutrition.period.panel.waiting') } : null}
      onClose={onClose}>
      {fat !== null && weight !== null && (
        <>
          {bodyFatExcludedBy === null && <p className="dash-caption day-foods-hint">{t('weight.period.panel.excludeFatHint')}</p>}
          <div className="day-foods">
            <Line name={labelOf('weight')} amount={kg(weight, language)} />
            <ul><EntryLine entry={fat} open={isOpen} onToggle={() => setIsOpen((was) => !was)} corrections={corrections} t={t} /></ul>
          </div>
        </>
      )}
    </PointPanel>
  )
}
