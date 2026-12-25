import type { RecordMark } from '../../data/useAllTime.js'

const DAY_MS = 86_400_000
const HEIGHT = 44
/** The highest and lowest a step can stand: room for the record's dot, and for the wash under the first. */
const TOP = 7
const LOW = 34
/** Where one value stands, with no other to be above or below. */
const ALONE = 0.7

/**
 * The best so far through time, a step up each time it was beaten, small: decoration beside the figures
 * it repeats. Across in percentages and up in pixels, so that a wide tile does not stretch its dots.
 */
export function MiniSteps({ history, lower, from, today }: { history: RecordMark[], lower: boolean, from: string, today: string }) {
  const values = history.map((mark) => mark.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const start = Date.parse(from)
  const end = Math.max(Date.parse(today), Date.parse(history.at(-1)!.localDate), start + DAY_MS)
  const across = (date: string) => Math.max(0, (Date.parse(date) - start) / (end - start) * 100)
  const share = (value: number) => (high === low ? ALONE : (lower ? high - value : value - low) / (high - low))
  const steps = history.map((mark, index) => {
    const next = history[index + 1]
    return { x: across(mark.localDate), y: LOW - share(mark.value) * (LOW - TOP), until: next === undefined ? 100 : across(next.localDate) }
  })
  return (
    <svg className="mini-steps" width="100%" height={HEIGHT} aria-hidden="true" focusable="false">
      {steps.map(({ x, y, until }, index) => {
        const before = steps[index - 1]
        return (
          <g key={index}>
            {until > x && <rect className="mini-steps-area" x={`${x}%`} y={y} width={`${until - x}%`} height={HEIGHT - y} />}
            {before !== undefined && <line className="mini-steps-rise" x1={`${x}%`} x2={`${x}%`} y1={before.y} y2={y} />}
            {until > x && <line className="mini-steps-level" x1={`${x}%`} x2={`${until}%`} y1={y} y2={y} />}
          </g>
        )
      })}
      {steps.map(({ x, y }, index) => (index === steps.length - 1
        ? <circle key={index} className="mini-steps-record" cx={`${x}%`} cy={y} r={4.5} />
        : <circle key={index} className="mini-steps-dot" cx={`${x}%`} cy={y} r={2.5} />))}
    </svg>
  )
}
