import { Fragment } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from '../../../i18n/index.js'
import { Card } from '../../../components/Card.js'
import type { StrengthExercise, StrengthSet, StrengthTotals, WorkoutSets as Sets } from '../../../data/useSessions.js'
import { useSourceNames } from '../../../data/useSourceNames.js'
import type { Translate } from '../../../format.js'
import { formatStopwatch, noBreak } from '../../detail/figureText.js'

const SEPARATOR = ' · '

/**
 * The exercises a connected app logged for this workout, with their sets, and the app they are from.
 * Absent for a workout without sets, so nobody who does not lift sees anything about a gym.
 *
 * Totals and best sets are the server's (core's query/strength.ts), which the coach reads too: this
 * card prints them and adds nothing up. Sets are entered and corrected in the app that sent them.
 */
export function WorkoutSets({ sets }: { sets: Sets | null | undefined }): ReactNode {
  const { t, i18n } = useTranslation()
  const { nameOf } = useSourceNames()
  if (sets === null || sets === undefined || sets.exercises.length === 0) return null
  const lead = [
    t('activity.workout.page.sets.from', { source: nameOf(sets.sourceId) }),
    ...(sets.totals.sets > 0 ? totalsText(sets.totals, i18n.language, t) : []),
  ]
  const hasWarmup = sets.exercises.some((exercise) => exercise.sets.some((set) => set.kind === 'warmup'))
  return (
    <Card span={12} label={t('activity.workout.page.sets.label')}>
      <p className="workout-sets-lead">{lead.join(SEPARATOR)}</p>
      <ul className="workout-exercises">
        {/* By place: one exercise can be done twice in a workout, and the list never reorders. */}
        {sets.exercises.map((exercise, i) => <Exercise key={i} exercise={exercise} />)}
      </ul>
      {hasWarmup && <p className="dash-caption">{t('activity.workout.page.sets.warmupsLeftOut')}</p>}
    </Card>
  )
}

function Exercise({ exercise }: { exercise: StrengthExercise }): ReactNode {
  const { t, i18n } = useTranslation()
  const { name, note, sets, totals, best } = exercise
  // Of a single set the totals and the best would only say that set again.
  const hasTotals = sets.filter((set) => set.kind !== 'warmup').length > 1
  return (
    <li className="workout-exercise">
      <div>
        <h3 className="workout-exercise-name">{name}</h3>
        {note !== null && <p className="workout-exercise-note">{note}</p>}
      </div>
      <div>
        <ol className="workout-exercise-sets">
          {itemsOf(sets).map((item, i) => <SetItem key={i} sides={item} />)}
        </ol>
        {hasTotals && (
          <p className="workout-exercise-totals">
            {totalsText(totals, i18n.language, t).join(SEPARATOR)}
            {best !== null && <>{SEPARATOR}{t('activity.workout.page.sets.best')} <SetFigures set={best} /></>}
          </p>
        )}
      </div>
    </li>
  )
}

/** The sets as they are drawn: a left and the right that follows it, of one number and kind, are one item. */
function itemsOf(sets: readonly StrengthSet[]): StrengthSet[][] {
  const items: StrengthSet[][] = []
  for (const set of sets) {
    const last = items.at(-1)
    const left = last?.length === 1 ? last[0]! : undefined
    if (left?.side === 'left' && set.side === 'right' && left.set === set.set && left.kind === set.kind) last!.push(set)
    else items.push([set])
  }
  return items
}

function SetItem({ sides }: { sides: StrengthSet[] }): ReactNode {
  const { t } = useTranslation()
  const { kind } = sides[0]!
  return (
    <li className="workout-set" data-kind={kind}>
      {kind !== undefined && <><span className="workout-set-kind">{t(`activity.workout.page.sets.kind.${kind}`)}</span>{' '}</>}
      {sides.map((set, i) => (
        <Fragment key={i}>
          {i > 0 && SEPARATOR}
          <SetFigures set={set} />
          <Effort set={set} />
        </Fragment>
      ))}
    </li>
  )
}

/** "24 kg × 15", which a screen reader hears as "24 kg, 15 reps". */
function SetFigures({ set }: { set: StrengthSet }): ReactNode {
  const { t, i18n } = useTranslation()
  const { side, kg, reps, seconds } = set
  const count = reps === undefined ? null : repsText(reps, i18n.language, t)
  const time = seconds === undefined ? null : timeText(seconds, i18n.language)
  const said = [count, time].filter((part) => part !== null)
  return (
    <>
      {side !== undefined && <>{t(`activity.workout.page.sets.side.${side}`)}{' '}</>}
      {kg === undefined ? said.join(SEPARATOR) : (
        <>
          {noBreak(`${numberText(kg, i18n.language)} kg`)}
          <span aria-hidden="true">
            {`\u00a0×\u00a0${[reps === undefined ? null : numberText(reps, i18n.language), time].filter((part) => part !== null).join(SEPARATOR)}`}
          </span>
          <span className="sr-only">{`, ${said.join(', ')}`}</span>
        </>
      )}
    </>
  )
}

/** Both as the gym writes them, in either language. */
function Effort({ set: { rpe, rir } }: { set: StrengthSet }): ReactNode {
  const { i18n } = useTranslation()
  const parts = [
    ...(rpe === undefined ? [] : [noBreak(`RPE ${numberText(rpe, i18n.language)}`)]),
    ...(rir === undefined ? [] : [noBreak(`RIR ${numberText(rir, i18n.language)}`)]),
  ]
  return parts.length === 0 ? null : <> <span className="workout-set-effort">{parts.join(' ')}</span></>
}

function totalsText({ sets, reps, seconds, kg }: StrengthTotals, language: string, t: Translate): string[] {
  return [
    noBreak(t('activity.workout.page.sets.sets', { count: sets })),
    ...(reps === null ? [] : [repsText(reps, language, t)]),
    ...(seconds === null ? [] : [noBreak(t('activity.workout.page.sets.timed', { value: timeText(seconds, language) }))]),
    ...(kg === null ? [] : [noBreak(t('activity.workout.page.sets.kgTotal', { value: numberText(kg, language) }))]),
  ]
}

const repsText = (reps: number, language: string, t: Translate) =>
  noBreak(t('activity.workout.page.sets.reps', { count: reps, value: numberText(reps, language) }))

/** Seconds as such under a minute, a stopwatch from there, as the fastest efforts word a difference. */
function timeText(seconds: number, language: string): string {
  if (seconds < 60) return noBreak(`${numberText(seconds, language)} s`)
  const whole = Math.floor(seconds)
  // "1:30.5": the stopwatch counts whole seconds, and the part it drops was logged too.
  return `${formatStopwatch(whole)}${numberText(seconds - whole, language).slice(1)}`
}

/** As many decimals as were logged, up to the two that the server adds up to. */
const numberText = (value: number, language: string) => value.toLocaleString(language, { maximumFractionDigits: 2 })
