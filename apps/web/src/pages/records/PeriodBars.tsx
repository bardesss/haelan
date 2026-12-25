import type { RecordBars } from '../../data/useAllTime.js'

const HEIGHT = 62
/** How much of its slot a bar fills. */
const FILL = 0.78

/** Every week or month as a bar and the record solid: decoration beside the figures it repeats. */
export function PeriodBars({ bars: { values, record } }: { bars: RecordBars }) {
  const highest = Math.max(...values, 0) || 1
  const slot = 100 / values.length
  return (
    <svg className="period-bars" width="100%" height={HEIGHT} aria-hidden="true" focusable="false">
      {values.map((value, index) => {
        const height = Math.max(0, value) / highest * HEIGHT
        return (
          <rect key={index} className={index === record ? 'period-bars-record' : 'period-bars-rest'} rx={1.5}
            x={`${(index + (1 - FILL) / 2) * slot}%`} width={`${FILL * slot}%`} y={HEIGHT - height} height={height} />
        )
      })}
    </svg>
  )
}
