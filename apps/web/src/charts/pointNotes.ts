import { createContext, useContext } from 'react'

/**
 * A strip's words about single points, one entry per point and undefined for a point with none: where
 * its value came from ("Estimated from the intraday average ..."). The tooltip prints it on a line
 * under the value and the accessible table in its note column; nothing is drawn on the chart, which is
 * what sets it apart from an annotation, whose words come with a dashed line.
 *
 * Published around a row by whoever knows the figure and read by the Sparkline inside it, as the
 * card's basis line is (components/basis.ts): a row's strip is about its numbers and their verdicts.
 */
export type PointNotes = readonly (string | undefined)[]

export const PointNotesContext = createContext<PointNotes | undefined>(undefined)

export function usePointNotes(): PointNotes | undefined {
  return useContext(PointNotesContext)
}
