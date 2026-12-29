/**
 * Stamped on every derived row. Bump it when a derivation function changes what it would
 * produce from the same tier 1 data, which is what makes a rebuild necessary rather than
 * optional. `rebuild/versions.ts` compares it against each person's stamp at boot and rebuilds
 * whoever is behind: directly, inside the person's own transaction, rather than by queueing days
 * for the drain to pick up, because a rebuild that marked days dirty and returned would report
 * success while the work was still outstanding.
 *
 * 2: M2b writes merged rows and a source mix, so a day derived under 1 has neither.
 * 3: M2c writes the sleep_* family, so a day derived under 2 has no sleep rows at all.
 * 4: M3b adds spo2, hrv and heart rate counts, the workout rollups, and a written-at stamp, so a
 *    day derived under 3 has no count rows, no workout rows, and a null stamp.
 * 5: M3f-E corrects two sleep derivation defects, so every sleep_*_minutes value derived under 4
 *    is wrong. Durations were summed as per segment roundings against a 30 second grid, inflating
 *    every total by about 7 minutes a night. And the vocabulary held four of the schema's six
 *    stage values, missing ASLEEP and RESTLESS, so a night recorded in the provider's classic
 *    non-staged model derived no stage, asleep, awake or efficiency figure at all. Under 5 such a
 *    night derives all of those except the three staged minutes, which it omits rather than
 *    writing as zero, because a night nobody staged has no deep, light or REM measurement.
 * 6: the catalogue caught up with the API, adding a third derived table - `observations`, for the
 *    categorical types that have no numeric value - alongside new metrics across samples. A person
 *    derived under 5 has an empty observations table and none of those metrics, and unlike the
 *    bumps above this one is less about a function computing something different and more about
 *    there being new rows to compute at all.
 * 7: M5d-A rekeys `samples` onto integers, and migration 0016 drops the old table rather than
 *    copying its 1.6 million rows, so every day derived under 6 was derived from rows that are no
 *    longer on disk. Nothing about what deriveDay computes changed - the same readings produce the
 *    same numbers - and the bump is here anyway, because tier 3 standing over an empty tier 2 is
 *    the exact state a stamp exists to prevent, and a mapping bump alone would say the layer below
 *    moved while leaving these rows claiming to have been derived from it.
 * 8: the cardio load family arrives - `cardio_load_edwards`, derived from the day's zone minutes
 *    rather than from any data type, because Google Health shows a cardio load number and the v4
 *    API exposes none. A day derived under 7 has no such row. Nothing else about what deriveDay
 *    computes changed.
 * 9: the activity band overlap arrives - active_minutes_{light,moderate,vigorous}_peak, the count
 *    of clock minutes carrying both an activity level and a peak heart rate zone. A day derived
 *    under 8 has no such rows, so the four band chart would draw its peak band empty and its other
 *    three bands as unsplit totals: wrong rather than absent, which is what makes this bump
 *    necessary rather than optional. probe/findings/activity-minute-overlap.md measured why the
 *    intersection has to be stored at all.
 * 10: phone-only days gain heart rate zone minutes and a cardio load, from the workouts' own heart
 *    rate sorted into zones from the #385 formula (age and that day's resting heart rate) when the
 *    day has no provider ceilings (derive/workoutZones.ts). A day derived under 9 lacks the
 *    time_in_heart_rate_zone_* and cardio_load_edwards rows it should have, and nothing marks it
 *    dirty on its own: its samples and sessions have not changed, only what deriveDay makes of them.
 * 11: the phase 2 review fixes change what deriveDay makes of unchanged data. Zone minutes count
 *    each minute once (D1, D2). A night split at midnight is filed on the date of its last piece
 *    (D4). The two hours a DST change repeats are bucketed apart rather than merged (D5). Every
 *    stored day can be wrong under 10, and nothing marks those days dirty on its own.
 * 12: sessions that are not a workout (countsAsWorkout: a sauna, a train journey) leave workout_count,
 *    workout_minutes and the zone minutes and load built from workouts. A day holding one still
 *    counts it under 11, and nothing marks that day dirty on its own.
 *
 * Not bumped when the unnamed copy of an excluded sauna became excluded with it (copiesOfExcluded):
 * only a day with an excluded session can differ, and migration 0044 queues every day with one.
 */
export const DERIVATION_VERSION = 12
