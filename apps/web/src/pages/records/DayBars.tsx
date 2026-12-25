import type { RecordBars } from '../../data/useAllTime.js'

const HEIGHT = 62
/** Where the record's own bar ends, under its dot. */
const TOP = 7
/** How much of its slot a bar fills. */
const FILL = 0.72

/** Every day on record as a faint line and the record solid: decoration beside the figures it repeats. */
export function DayBars({ bars }: { bars: RecordBars }) {
  const { values, record } = bars
  const highest = Math.max(...values, 0) || 1
  // One path for all of them: ten years are 400 bars, five times on the page.
  const faint = values.map((value, index) => {
    if (index === record || value <= 0) return ''
    const y = HEIGHT - value / highest * (HEIGHT - TOP)
    return `M${index + (1 - FILL) / 2} ${HEIGHT}V${y.toFixed(1)}h${FILL}V${HEIGHT}Z`
  }).join('')
  const middle = `${(record + 0.5) / values.length * 100}%`
  return (
    <svg className="day-bars" width="100%" height={HEIGHT} aria-hidden="true" focusable="false">
      <svg width="100%" height={HEIGHT} viewBox={`0 0 ${values.length} ${HEIGHT}`} preserveAspectRatio="none">
        <path className="day-bars-rest" d={faint} />
      </svg>
      <line className="day-bars-record" x1={middle} x2={middle} y1={TOP} y2={HEIGHT} />
      <circle className="day-bars-dot" cx={middle} cy={TOP} r={4.5} />
    </svg>
  )
}
