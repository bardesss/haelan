import type { ReactNode } from 'react'
import { valueParts } from '../../components/FigureRow.js'
import { formatLocalDate } from '../../format.js'
import { useTranslation } from '../../i18n/index.js'
import { PanelRow } from '../period/PanelRow.js'
import { DayBars } from './DayBars.js'
import { MiniSteps } from './MiniSteps.js'
import { gainText, isLower, recordKey, recordName, recordRateText, recordTitle, recordTypeText, recordValueText } from './recordsText.js'
import type { AnyRecord } from './recordsText.js'

/** One record as a figure with its history small under it: a button that opens its panel at itself. */
export function RecordTile({ of, from, today, isOpen, onOpen, onClose, panel }: {
  of: AnyRecord
  /** The first day of the page, where every small history starts, so that they compare. */
  from: string
  today: string
  isOpen: boolean
  onOpen: (key: string) => void
  onClose: () => void
  panel: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const c = { t, language: i18n.language, today }
  const { record } = of
  const value = recordValueText(of, record.value, c)
  const date = formatLocalDate(record.localDate, c.language)
  const { number, unit } = valueParts(value)
  const when = (
    <>
      <span className="record-tile-date">{date}</span>
      <span className="record-tile-gain">{gainText(of, c)}</span>
    </>
  )
  return (
    <PanelRow id={recordKey(of)} look="tile" onOpen={onOpen} onClose={onClose} panel={isOpen ? panel : null}
      label={[`${recordTitle(of, c)}: ${value}`, date, ...(record.isNew ? [t('records.new')] : [])].join(', ')}>
      <span className="label record-tile-name">
        {recordName(of, t)}
        {record.isNew && <span className="record-new">{t('records.new')}</span>}
      </span>
      <span className="record-tile-value">{number}{unit !== null && <span className="figure-row-unit">{unit}</span>}</span>
      {of.of === 'day' ? <>{when}<DayBars bars={of.record.bars} /></> : (
        <>
          {/* Rendered without words too: a row's tiles share their lines. */}
          <span className="record-tile-more">{recordRateText(of.record, c) ?? recordTypeText(of.record, c)}</span>
          <MiniSteps history={record.history} lower={isLower(of)} from={from} today={today} />
          {when}
        </>
      )}
    </PanelRow>
  )
}
