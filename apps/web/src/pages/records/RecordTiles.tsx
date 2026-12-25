import type { PanelProps } from './opened.js'
import { RecordPanel } from './RecordPanel.js'
import { RecordTile } from './RecordTile.js'
import { recordKey } from './recordsText.js'
import type { AnyRecord } from './recordsText.js'

/** A grid of records of one kind, `least` columns at the least, so that one or two do not stretch over the card. */
export function RecordTiles({ records, least, most, from, today, opened, onOpen, onClose }: {
  records: AnyRecord[], least: number, most: number
} & PanelProps) {
  const [first] = records
  if (first === undefined) return null
  return (
    <div className="record-tiles" data-of={first.of} data-category={first.of === 'session' ? first.record.category : undefined}
      data-columns={Math.min(most, Math.max(least, records.length))}>
      {records.map((of) => {
        const key = recordKey(of)
        const isOpen = opened?.at === 'tile' && opened.key === key
        return (
          <RecordTile key={key} of={of} from={from} today={today} isOpen={isOpen} onOpen={(pressed) => onOpen(pressed, 'tile')} onClose={onClose}
            panel={isOpen && <RecordPanel of={of} today={today} onClose={onClose} />} />
        )
      })}
    </div>
  )
}
