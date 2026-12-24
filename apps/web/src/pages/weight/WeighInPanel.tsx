import { useTranslation } from '../../i18n/index.js'
import { dashboardLink } from '../../controls/deepLink.js'
import type { BodyMetric, WeightReading } from '../../data/periodTypes.js'
import { kg } from '../../format.js'
import { formatLongDate } from '../dashboard/glanceText.js'
import { PointPanel } from '../period/PointPanel.js'
import type { PutBackState } from '../period/usePutBack.js'
import { bodyValue } from './weightText.js'

/**
 * One weigh-in's panel, the same from its circle and from its row: what the scale read that day, the
 * day on the dashboard, and excluding it, or putting an excluded one back.
 */
export function WeighInPanel({ reading, labelOf, putBackState, onPutBack, onAnnotate, onClose }: {
  reading: WeightReading
  labelOf: (metric: BodyMetric) => string
  putBackState: PutBackState
  onPutBack: () => void
  onAnnotate: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const { localDate, weight, bodyFat, excludedBy } = reading
  const isExcluded = excludedBy !== null
  return (
    <PointPanel title={formatLongDate(localDate, language)}
      subtitle={isExcluded ? t('weight.period.panel.excluded') : null}
      rows={[
        ...(weight === null ? [] : [{ label: labelOf('weight'), value: kg(weight, language) }]),
        ...(bodyFat === null ? [] : [{ label: labelOf('body_fat'), value: bodyValue('percent', bodyFat, language, t) }]),
      ]}
      open={{ to: dashboardLink(localDate), text: t('weight.period.panel.openDay') }}
      onAnnotate={isExcluded ? null : onAnnotate}
      onPutBack={isExcluded && putBackState !== 'waiting' ? onPutBack : undefined} busy={putBackState === 'saving'}
      notice={putBackState === 'failed' ? { kind: 'error', text: t('weight.period.panel.putBackFailed') }
        : putBackState === 'waiting' ? { kind: 'status', text: t('weight.period.panel.putBackWaiting') } : null}
      onClose={onClose} />
  )
}
