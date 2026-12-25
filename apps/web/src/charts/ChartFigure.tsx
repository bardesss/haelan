import { useId, useState } from 'react'
import type { RefObject, CSSProperties, ReactNode } from 'react'
import { useBasisId } from '../components/basis.js'
import { useTranslation } from '../i18n/index.js'
import type { ChartTap } from './useChart.js'

/** A column's name, with a shorter one to print on a narrow screen where the full ones do not fit side by side. */
export type ChartColumn = string | { name: string, short: string }

export type ChartTable = {
  columns: ChartColumn[]
  rows: (string | number)[][]
}

// Accessible chart: a name, the card's basis line as description, and the same numbers as a table.
export function ChartFigure({ label, table, host, style, tap, tableToggle = true, tapWords, tableShown, tableId: ownTableId, keys }: {
  label: string
  table: ChartTable
  host: RefObject<HTMLDivElement | null>
  style: CSSProperties
  /**
   * useChart's own tap record, handed straight back. Present only below the breakpoint and only
   * for a chart whose points can be annotated, which is what keeps this footer row byte-identical
   * on a desktop: undefined here and the row renders exactly what it rendered before this existed.
   */
  tap?: ChartTap
  /**
   * False drops the visible "show numbers" control, for the dashboard's compact charts, which the
   * approved design draws with nothing under them. Only the control goes: the table below stays in
   * the markup exactly as it is before the control is pressed (sr-only, in the accessibility tree),
   * so a screen reader is handed the same numbers either way. True, the default, is every other
   * chart in the app, byte for byte what this component rendered before the prop existed.
   */
  tableToggle?: boolean
  /**
   * The tap control's words when a tapped point opens something other than the annotate panel:
   * the dashboard's strips open the day (Sparkline's `opensDay`). Undefined is the annotate words.
   */
  tapWords?: { idle: string, named: (name: string) => string }
  /**
   * Set, the table is shown or hidden by a control outside this figure, one for several charts
   * stacked in one card (a workout's heart rate, pace and cadence), and this figure draws no
   * control of its own; `tableId` is then the table's id, for that control's aria-controls.
   */
  tableShown?: boolean
  tableId?: string
  /** The control a keyboard moves over the bars with (DailyBarChart's), laid over the chart. */
  keys?: ReactNode
}) {
  const describedBy = useBasisId()
  const { t } = useTranslation()
  // Component state, not localStorage, following HeartRateRange's own band toggle and the reason
  // given there: this is a fact about the view rather than about the reader, and nothing asks it to
  // survive a navigation.
  const [ownShown, setShown] = useState(false)
  const generatedId = useId()
  const tableId = ownTableId ?? generatedId
  const controlled = tableShown !== undefined
  const shown = tableShown ?? ownShown
  const toggle = tableToggle && !controlled
  // An excluded day says so in every value cell, in columns a phone makes narrower than the word. The
  // same word with soft hyphens in it breaks at a syllable, also in a browser with no Dutch dictionary.
  const excludedText = t('charts.absence.excluded')
  const cellText = (cell: string | number) => (shown && cell === excludedText ? t('charts.absence.excludedBreaks') : cell)

  return (
    // The margin reset is a class (.chart-figure), not an inline style: inline, it beat the detail
    // pages' card-label gap and a chart card's label sat flush on its chart.
    <figure className={keys ? 'chart-figure is-keyed' : 'chart-figure'}>
      <div ref={host} role="img" aria-label={label} aria-describedby={describedBy} style={style} />
      {keys}
      {/*
        The table below is rendered, and in the accessibility tree, whether this control has been
        pressed or not. That is the whole design of this control and the reason it is not a
        <details>: collapsed <details> content leaves the accessibility tree, so wrapping the table
        in one would take it away from the screen readers who are currently its only audience, in
        the name of giving it to everyone else. This button changes pixels only, the same rule
        app.css states for the collapsed rail.
      */}
      {/*
        Two shapes rather than one with a conditional gap: above the breakpoint `tap` is undefined
        and this row is exactly the row it has always been, which is the promise this task makes
        about the desktop. Below it the two controls sit at opposite ends and are allowed to wrap,
        because "Annotate 12 September" beside "Show numbers" is most of a 375px card.
      */}
      {(toggle || tap) && <div style={tap
        ? { display: 'flex', justifyContent: 'space-between', gap: 'var(--space-2)', flexWrap: 'wrap' }
        : { display: 'flex', justifyContent: 'flex-end' }}>
        {/*
          Disabled until a tap has landed, and labelled with what that tap chose. The label is the
          only confirmation of the selection that outlives the tooltip, so it names the point
          rather than the chart: a reader who taps one bar, scrolls, and comes back can read which
          point this is about to open. aria-disabled, as a save closes the note dialog onto this
          control and the read after it clears the tap: disabled, it would drop the focus.
        */}
        {tap && (
          <button type="button" className="chart-annotate" aria-disabled={tap.name === null} onClick={tap.annotate}>
            {tap.name === null ? tapWords?.idle ?? t('charts.annotate.idle')
              : tapWords?.named(tap.name) ?? t('charts.annotate.point', { point: tap.name })}
          </button>
        )}
        {toggle && (
          <button type="button" className="chart-table-toggle" aria-expanded={shown} aria-controls={tableId}
            aria-label={t(shown ? 'charts.tableToggle.hideFor' : 'charts.tableToggle.showFor', { label })}
            onClick={() => setShown((current) => !current)}>
            {t(shown ? 'charts.tableToggle.hide' : 'charts.tableToggle.show')}
          </button>
        )}
      </div>}
      {/*
        The wrapper is what keeps this table out of the page's width while it is hidden, and
        .sr-only alone cannot do it. A table's used width is floored at its min-content width, so
        `width: 1px` does not shrink one: measured in a browser, this table stays about 400px
        however small it is asked to be, and being absolutely positioned it then stretched the
        document's scrollable area past the viewport. Every chart page carried a horizontal
        scrollbar because of it, a couple of pixels wide and easy to read as a rendering quirk.

        A div has no such floor, so the wrapper really is 1px, and because .sr-only positions it
        the wrapper becomes this table's containing block: its overflow: hidden clips the table
        rather than letting it push the page. table-layout: fixed, max-width and contain were all
        measured first and none of them shrink a table. The class stays on the table as well so
        that what a screen reader reads is unchanged.

        Shown, the same floor is why .chart-table is a scroll box rather than a plain block: the
        table is allowed to be as wide as it needs and scrolls inside the card, and a year's 365
        rows scroll vertically instead of pushing the page down.
      */}
      <div id={tableId} className={shown ? 'chart-table' : 'sr-only'}>
      <table className={shown ? '' : 'sr-only'}>
        <caption>{label}</caption>
        <thead>
          {/* The full name stays for a screen reader at every width; the short one is only ever seen. */}
          <tr>{table.columns.map((c) => (typeof c === 'string' ? <th key={c} scope="col">{c}</th> : (
            <th key={c.name} scope="col">
              <span className="chart-column-name">{c.name}</span>
              <span className="chart-column-short" aria-hidden="true">{c.short}</span>
            </th>
          )))}</tr>
        </thead>
        <tbody>
          {/*
            Keyed by index, not by row[0]: every chart before IntradayHeartRate keyed on a date,
            unique per row by construction, so an index key would have been indistinguishable from
            one. IntradayHeartRate draws one row per point per source, and two sources reporting
            the same minute (readIntraday's own reason to keep sources separate at all) print the
            same time in row[0], so a row[0] key collided across sources: a real duplicate-key case,
            not a hypothetical one. An index key is the right tool specifically because this table
            is never reordered and never filtered (`rows` is rebuilt fresh from `points`/`days` on
            every render, in the same order, with no row ever inserted, removed or resorted in
            place), which is the one condition under which an index key is not the smell it usually
            is.
          */}
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, i) => (
                i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cellText(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  )
}
