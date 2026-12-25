import { RECORD_CATEGORY_ORDER } from '@haelan/core/exercise-category'
import type { ExerciseCategory } from '@haelan/core/exercise-category'
import type { SessionRecordStory } from '../../data/useAllTime.js'
import { effortOf, isFastest } from './recordsText.js'

/** Fewer distances than this make no line worth reading. */
const PACE_POINTS = 3
/** With this many tiles or fewer a card needs only half the row. */
const HALF = 2
const BEFORE_FASTEST = ['longest', 'furthest', 'most-climb']

const placeOf = ({ category, kind }: SessionRecordStory): number =>
  (isFastest(kind) ? BEFORE_FASTEST.length + (effortOf(category, kind)?.meters ?? 0) : BEFORE_FASTEST.indexOf(kind))

/** Whether a sport's fastest times are drawn against their distance: a run's pace or a ride's speed. */
export function hasPace(category: ExerciseCategory, records: SessionRecordStory[]): boolean {
  return (category === 'run' || category === 'ride') && records.filter(({ kind }) => isFastest(kind)).length >= PACE_POINTS
}

/**
 * The sports with a record, in the app's own order, each with its records in theirs: longest, furthest
 * and most climb, then the fastest by distance. Half cards that follow each other share a row; one left
 * alone takes all of it, so that no row ends in a gap.
 */
export function sportsOf(all: SessionRecordStory[]): { category: ExerciseCategory, records: SessionRecordStory[], span: 6 | 12 }[] {
  const sports = RECORD_CATEGORY_ORDER
    .map((category) => ({ category, records: all.filter((record) => record.category === category).sort((a, b) => placeOf(a) - placeOf(b)) }))
    .filter(({ records }) => records.length > 0)
  let paired = false
  return sports.map((sport, index) => {
    const half = sport.records.length <= HALF
    const next = sports[index + 1]
    const starts = half && !paired && next !== undefined && next.records.length <= HALF
    const span = paired || starts ? 6 as const : 12 as const
    paired = starts
    return { ...sport, span }
  })
}
