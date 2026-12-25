/**
 * How a record grew: every step it took, the 3 best, what it beat, and whether that is news.
 *
 * The one rule for what holds a record, for days and for workouts alike: the last step of a history
 * is the record. `sessionRecordsOf` reads it too, so the workout page's best is the same one.
 *
 * Values arrive already in the whole unit they are printed in, so a tie on screen is a tie here and
 * no step reads "0 m more".
 *
 * **No eligibility filter.** An excluded metric's day never reaches a caller (see readAllTime) and a
 * correction's value is already in its row, so a filter here would apply a rule twice.
 *
 * **Coverage keeps no day out, not even of the 3 best.** Hours without a watch can only make a total
 * too low, so a high total is still true. Measured on the household archive: no metric's record
 * holder changes at any coverage threshold, while three of the ten best step days sit below 0.75.
 * Leaving those out would hide days that really were that good.
 */
import { shiftLocalDate } from '../derive/localDay.ts'

/** One day's or workout's value, in the whole unit it is printed in. */
export interface RecordMark { localDate: string, value: number }
export interface WorkoutMark extends RecordMark { sessionId: string }

export interface RecordStory<M extends RecordMark> {
  /** Each mark better than all before it, oldest first; never empty, and the last is the record. */
  history: M[]
  /** The best marks, best first, at most TOP_COUNT; the first is the record. */
  top: M[]
  /** What the record is compared with, or null for a first value. */
  before: M | null
  /** The record beat `before` by at least 1%. */
  clear: boolean
  /** Clear, and set less than NEW_DAYS before today. */
  isNew: boolean
}

/** `lower` is true where less is better: a fastest time. */
export interface StoryRule { lower: boolean, today: string }

export const TOP_COUNT = 3
/** A record is compared with the best that stood this many days before it. */
export const BEFORE_DAYS = 30
export const NEW_DAYS = 30

/** By date. The sort is stable, so one day's workouts keep the order they came in. */
function inDateOrder<M extends RecordMark>(marks: readonly M[]): M[] {
  return [...marks].sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0))
}

function stepsOf<M extends RecordMark>(ordered: readonly M[], lower: boolean): M[] {
  const steps: M[] = []
  for (const mark of ordered) {
    const best = steps.at(-1)
    // Strictly better: a tie stays with whoever did it first.
    if (best === undefined || (lower ? mark.value < best.value : mark.value > best.value)) steps.push(mark)
  }
  return steps
}

/** Every mark better than all before it, oldest first; empty for no marks. */
export function historyOf<M extends RecordMark>(marks: readonly M[], lower: boolean): M[] {
  return stepsOf(inDateOrder(marks), lower)
}

/**
 * The best that stood BEFORE_DAYS before the record, or the step just before it when nothing is that
 * old. So a small gain on Thursday does not undo a large one on Monday: both count from the best
 * before that week.
 */
function beforeOf<M extends RecordMark>(history: readonly M[]): M | null {
  const record = history.at(-1)
  if (record === undefined) return null
  const standing = shiftLocalDate(record.localDate, -BEFORE_DAYS)
  return history.filter((step) => step.localDate <= standing).at(-1) ?? history.at(-2) ?? null
}

/** How much the record gained, as a share of what it is compared with: 0 without one, Infinity from 0. */
export function gainShareOf(record: RecordMark, before: RecordMark | null): number {
  if (before === null) return 0
  return Math.abs(record.value - before.value) / Math.abs(before.value)
}

// On whole numbers rather than on gainShareOf, whose division could land a hair under 1%.
function isClear(record: RecordMark, before: RecordMark | null): boolean {
  return before !== null && 100 * Math.abs(record.value - before.value) >= Math.abs(before.value)
}

/** A record's whole story, or null for no marks. */
export function storyOf<M extends RecordMark>(marks: readonly M[], rule: StoryRule): RecordStory<M> | null {
  const ordered = inDateOrder(marks)
  const history = stepsOf(ordered, rule.lower)
  const record = history.at(-1)
  if (record === undefined) return null
  const before = beforeOf(history)
  const clear = isClear(record, before)
  return {
    history,
    // Stable over the date order, so of equal values the earlier comes first.
    top: [...ordered].sort((a, b) => (rule.lower ? a.value - b.value : b.value - a.value)).slice(0, TOP_COUNT),
    before,
    clear,
    isNew: clear && record.localDate > shiftLocalDate(rule.today, -NEW_DAYS),
  }
}
