import { useId } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import { WeightMonths } from '../../charts/WeightMonths.js'
import type { WeightMonth, WeightPeriodData } from '../../data/periodTypes.js'
import { emphasise } from '../detail/periodText.js'
import { EmphasisedText } from '../period/EmphasisedText.js'
import { kg } from './weightText.js'

/** Fewer months than this is no history to draw. */
const MIN_MONTHS = 3
export const hasAllYears = ({ months }: Pick<WeightPeriodData, 'months'>): boolean => months.length >= MIN_MONTHS

const monthAndYear = ({ month }: WeightMonth, language: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString(language, { month: 'short', year: 'numeric', timeZone: 'UTC' })

/** The whole archive by month, the same whichever period is chosen, and its highest and lowest month. */
export function AllYears({ data, span }: { data: Pick<WeightPeriodData, 'months' | 'highest' | 'lowest'>, span: number }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const captionId = useId()
  if (!hasAllYears(data)) return null
  const extremes = (['highest', 'lowest'] as const).flatMap((which) => {
    const month = data[which]
    return month === null ? [] : [emphasise(t, `weight.period.allYears.${which}`,
      { weight: kg(month.mean, language), month: monthAndYear(month, language) }, ['weight'])]
  })
  const label = t('weight.period.allYears.label')
  return (
    <Card span={span} label={label}>
      <BasisContext.Provider value={captionId}><WeightMonths months={data.months} label={label} /></BasisContext.Provider>
      <p id={captionId} className="dash-caption">{t('weight.period.allYears.caption')}</p>
      {extremes.map((line, index) => <p key={index} className="workout-hero-line"><EmphasisedText line={line} /></p>)}
    </Card>
  )
}
