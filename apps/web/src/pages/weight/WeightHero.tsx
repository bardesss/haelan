import { useId } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { BasisContext } from '../../components/basis.js'
import type { WeightPeriodData } from '../../data/periodTypes.js'
import { kg } from '../../format.js'
import { thisPeriod } from '../detail/periodText.js'
import type { Emphasised } from '../detail/periodText.js'
import { EmphasisedText } from '../period/EmphasisedText.js'
import { asOfWords, changeLine, lastLine, usualLine, yearAgoLine } from './weightText.js'

/**
 * The Weight page's lead: PeriodHero's markup with the chart across the card under the words, and
 * every line plain, since the page calls no change good or bad. Without a weigh-in in the period it
 * says so and names the last one. Nothing at all for someone who never had one, unless a panel opened
 * from the chart is still open. A chosen source with nothing at all does say so, since the archive may
 * hold weigh-ins from another one.
 */
export function WeightHero({ data, oneSource = false, chart, comparing = false, panel }: {
  data: WeightPeriodData
  /** Whether the read is of one chosen source. */
  oneSource?: boolean
  /** The large chart, or null for a period with nothing to draw. */
  chart: ReactNode
  /** Whether the chart draws last year's line, which the caption then names. */
  comparing?: boolean
  /** The PointPanel of a weigh-in opened from the chart, which can outlast it; the list draws its own. */
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.language
  const changeId = useId()
  const { period, weight } = data
  const emptySource = oneSource && data.parts.length === 0
  if (weight === null && data.months.length === 0 && panel === null && !emptySource) return null

  const change: Emphasised = weight === null
    ? [{ text: t('weight.period.none', { period: thisPeriod(period.range, t) }), strong: false }]
    : changeLine(weight, period, language, t)
  const asOf = weight === null ? null : asOfWords(weight, period, language, t)
  const under = [usualLine(data, language, t), lastLine(data, language, t), yearAgoLine(data, language, t)]
    .filter((line) => line !== null)

  return (
    <Card span={12} label={t('weight.period.hero')}>
      <div className="dash-lead detail-hero">
        <div>
          {weight !== null && <div className="dash-headline detail-hero-value">{kg(weight.value, language)}</div>}
          {asOf !== null && <p className="workout-hero-line">{asOf}</p>}
          <p id={changeId} className="workout-hero-line"><EmphasisedText line={change} /></p>
          {under.map((line, index) => <p key={index} className="workout-hero-line"><EmphasisedText line={line} /></p>)}
        </div>
      </div>
      {(chart !== null || panel !== null) && (
        <div className="period-hero-strip">
          {chart !== null && (
            <>
              <BasisContext.Provider value={changeId}>{chart}</BasisContext.Provider>
              <div className="period-hero-captions">
                <p className="dash-caption">{t(comparing ? 'weight.period.captionCompared' : 'weight.period.caption')}</p>
                <p className="dash-caption period-hero-hint">{t('weight.period.hint')}</p>
              </div>
            </>
          )}
          {panel !== null && <div className="period-hero-panel">{panel}</div>}
        </div>
      )}
    </Card>
  )
}
