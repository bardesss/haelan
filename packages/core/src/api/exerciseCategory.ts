/**
 * The one map from an exercise type to the category it is read as, shared by core and the web.
 *
 * A category rather than a type, because the API declares 374 exercise types and a real
 * archive holds about a dozen: an icon per type would be drawings nobody ever sees, and a reader
 * scans at the level of "the runs in a month", not the difference between RUNNING and TREADMILL.
 *
 * `other` is a real category with a real glyph, not an absence. Every row carries a mark.
 *
 * Browser-safe: imports nothing, so apps/web can read it through `@haelan/core/exercise-category`
 * without pulling the database into the bundle (exercise-category-subpath.test.ts holds that).
 */
export const EXERCISE_CATEGORIES = ['run', 'walk', 'ride', 'swim', 'strength', 'cardio', 'other'] as const

export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number]

/**
 * The order a page lists the categories' records in: the sports with distances first, the busiest
 * of them leading, then the ones that keep only a longest session. sessionMarksOf lists them in
 * this order and the Records page draws its cards in it.
 */
export const RECORD_CATEGORY_ORDER: readonly ExerciseCategory[] = ['run', 'ride', 'walk', 'swim', 'strength', 'cardio', 'other']

/**
 * The type a category is named after, whose label would only repeat the category's own: a Records
 * row under "Running" names its type only when it was something else (a trail run, a treadmill).
 * Null where no one type is the category's plain form, so every type there is named.
 */
export const PLAIN_TYPE: Readonly<Record<ExerciseCategory, string | null>> = {
  run: 'RUNNING',
  ride: 'BIKING',
  walk: 'WALKING',
  swim: 'SWIMMING',
  strength: null,
  cardio: null,
  other: null,
}

/**
 * Written out rather than inferred from the name: `SPORT` contains no clue, `STROLLER_WALK` is a
 * walk and `TREADMILL` is a run. A type absent here is `other`, and exercise-category.test.ts goes
 * red for any enum value that is neither listed here nor deliberately `other`.
 */
const BY_TYPE: Readonly<Record<string, ExerciseCategory>> = {
  RUNNING: 'run',
  TREADMILL: 'run',
  TRAIL_RUN: 'run',
  INCLINE_RUN: 'run',
  TRACK_RUN: 'run',
  ULTRA_RUNNING: 'run',
  SKYRUNNING: 'run',
  STROLLER_RUN: 'run',
  CANICROSS: 'run',
  TRACK_AND_FIELD: 'run',

  WALKING: 'walk',
  HIKING: 'walk',
  STROLLER_WALK: 'walk',
  TREADMILL_WALK: 'walk',
  INCLINE_WALK: 'walk',
  NORDIC_WALKING: 'walk',
  POWER_WALKING: 'walk',
  WALK_WITH_WEIGHTS: 'walk',
  RUCKING: 'walk',
  BACKPACKING: 'walk',
  DOG_WALKING: 'walk',
  RACE_WALKING: 'walk',

  BIKING: 'ride',
  OUTDOOR_BIKE: 'ride',
  MOUNTAIN_BIKE: 'ride',
  ELECTRIC_BIKE: 'ride',
  STATIONARY_BIKE: 'ride',
  SPINNING: 'ride',
  ASSAULT_BIKE: 'ride',
  HAND_CYCLING: 'ride',
  GRAVEL_BIKING: 'ride',
  CYCLOCROSS: 'ride',
  BMX: 'ride',
  TRACK_CYCLING: 'ride',
  BIKEPACKING: 'ride',
  // Studio classes on a stationary bike, the last one standing in a pool.
  SOULCYCLE: 'ride',
  LES_MILLS_THE_TRIP: 'ride',
  AQUA_CYCLING: 'ride',

  SWIMMING: 'swim',
  SWIMMING_POOL: 'swim',
  SWIMMING_OPEN_WATER: 'swim',

  WEIGHTLIFTING: 'strength',
  STRENGTH_TRAINING: 'strength',
  FUNCTIONAL_STRENGTH_TRAINING: 'strength',
  POWERLIFTING: 'strength',
  FREE_WEIGHTS: 'strength',
  WEIGHT_MACHINES: 'strength',
  WEIGHTS: 'strength',
  BODY_WEIGHT: 'strength',
  CALISTHENICS: 'strength',
  RESISTANCE_BANDS: 'strength',
  CORE_TRAINING: 'strength',
  TRX: 'strength',
  OLYMPIC_WEIGHTLIFTING: 'strength',
  SANDBAG_TRAINING: 'strength',
  SLED_PUSH: 'strength',
  ISOMETRIC_TRAINING: 'strength',

  // The unspecific ones, and between them the commonest thing in a real archive. They are not
  // `other`: a device that says only "a workout" has still told us it was cardio.
  CARDIO_WORKOUT: 'cardio',
  WORKOUT: 'cardio',
  AEROBIC_WORKOUT: 'cardio',
  CARDIO_SCULPT: 'cardio',
  HIIT: 'cardio',
  INTERVAL_WORKOUT: 'cardio',
  TABATA_WORKOUT: 'cardio',
  CIRCUIT_TRAINING: 'cardio',
  BOOTCAMP: 'cardio',
  CROSS_TRAINING: 'cardio',
  CROSSFIT: 'cardio',
  ELLIPTICAL: 'cardio',
  ROWING: 'cardio',
  ROWING_MACHINE: 'cardio',
  STAIRCLIMBER: 'cardio',
  STEP_TRAINING: 'cardio',
  JUMPING_ROPE: 'cardio',
  STEP_AEROBICS: 'cardio',
  DANCE_CARDIO: 'cardio',
  CARDIO_KICKBOXING: 'cardio',
  LES_MILLS_BODY_COMBAT: 'cardio',
  BATTLE_ROPES: 'cardio',
  PLYOMETRICS: 'cardio',
  STROLLER_FITNESS: 'cardio',
  OBSTACLE_COURSE_RACING: 'cardio',
  HYROX: 'cardio',
  SKI_ERG: 'cardio',
  ROW_HOUSE: 'cardio',
  F45_TRAINING: 'cardio',
  ORANGETHEORY: 'cardio',
  BARRYS: 'cardio',
  BODY_FIT_TRAINING: 'cardio',
  ONE_REBEL: 'cardio',
}

/** The category to draw for a session's type, or `other` for one nobody mapped and for none. */
export function exerciseCategory(type: string | null): ExerciseCategory {
  if (type === null) return 'other'
  return BY_TYPE[type] ?? 'other'
}

/**
 * The types Google lists as exercise that are not a workout: travel, heat and cold, chores at the
 * stove or the shop, and sitting at a screen. Every type here is one Google added after this app
 * first counted workouts; the older doubtful ones (MEDITATE, MOTORCYCLE, HOUSEHOLD_CHORES) still
 * count, since moving one changes figures people already know. DRIVING_RANGE is golf.
 */
const NOT_A_WORKOUT: ReadonlySet<string> = new Set([
  'TRAIN_TRAVEL', 'DRIVING',
  'SAUNA', 'STEAM_ROOM', 'COLD_PLUNGE', 'CONTRAST_THERAPY', 'SHOWERING',
  'COOKING', 'LAUNDRY', 'GROCERY_SHOPPING', 'CHILDCARE',
  'ESPORTS',
])

/**
 * Whether a session of this type counts as a workout. One that does not is still listed and opens
 * its own page, but is in no workout count or time, holds no record, and its heart rate makes no
 * zone minutes. An unknown type counts, as it always has. The one rule for core, the server and the
 * web; derive/workoutSessions.ts applies it to a list that may hold two copies of one event.
 */
export function countsAsWorkout(type: string | null): boolean {
  return type === null || !NOT_A_WORKOUT.has(type)
}

/** Whether a session was recorded without any type, or with the API's own word for a type that was never set. */
export function hasNoType(type: string | null): type is null | 'EXERCISE_TYPE_UNSPECIFIED' {
  return type === null || type === 'EXERCISE_TYPE_UNSPECIFIED'
}

const UNNAMED: ReadonlySet<string> = new Set(['WORKOUT', 'OTHER', 'ACTIVITY', 'EXERCISE_TYPE_UNSPECIFIED'])

/** Whether the type says only that something was recorded, not what: the phone's word for a type it has none for. */
export function namesNoActivity(type: string | null): boolean {
  return type === null || UNNAMED.has(type)
}

/**
 * Whether the type leaves open what the workout was, so it may have been strength training: one that
 * names no activity, or the watch's own catch-all, CARDIO_WORKOUT, which reads as cardio all the same.
 */
export function isGeneralWorkout(type: string | null): boolean {
  return namesNoActivity(type) || type === 'CARDIO_WORKOUT'
}

// The endurance sports outside the run, walk, ride and swim categories: 'cardio' holds rowing beside
// HIIT, and the rest are 'other'.
const OTHER_ENDURANCE: ReadonlySet<string> = new Set([
  'ROWING', 'ROWING_MACHINE', 'KAYAKING', 'CANOEING', 'OUTRIGGER_CANOEING', 'SURFSKI', 'DRAGON_BOATING',
  'ELLIPTICAL', 'STAIRCLIMBER', 'SKI_ERG',
  'CROSS_COUNTRY_SKI', 'BACKCOUNTRY_SKIING', 'SPLITBOARDING', 'SKIJORING', 'ROLLER_SKIING', 'SNOWSHOEING',
  'SPEED_SKATING', 'SKATING', 'ICE_SKATING', 'ROLLERBLADING', 'ROLLER_SKATING',
  'TRIATHLON', 'DUATHLON', 'AQUATHLON', 'BIATHLON', 'SWIM_RUN', 'ORIENTEERING', 'WATER_JOGGING', 'RACING_WHEELCHAIR',
])

/**
 * Whether the type clearly names an endurance sport, which a few logged sets do not turn into strength
 * training: a run with push-ups after it stays a run.
 */
export function isEndurance(type: string | null): boolean {
  return ['run', 'walk', 'ride', 'swim'].includes(exerciseCategory(type)) || (type !== null && OTHER_ENDURANCE.has(type))
}

const NOT_FOR_RECORDS: ReadonlySet<string> = new Set([
  'TREADMILL', 'STATIONARY_BIKE', 'SPINNING', 'ASSAULT_BIKE', 'ELECTRIC_BIKE', 'TREADMILL_WALK',
  'SOULCYCLE', 'LES_MILLS_THE_TRIP', 'AQUA_CYCLING',
])

/** Indoor or assisted variants that do not count toward distance or speed records. */
export function countsForDistanceRecords(type: string | null): boolean {
  return type === null || !NOT_FOR_RECORDS.has(type)
}

// The incline run and walk are the treadmill's own; the cardio machines stand in one place.
// Records read this set for the climb alone (no most climb indoors); which types count toward
// distance and speed is countsForDistanceRecords' alone.
const INDOOR: ReadonlySet<string> = new Set([
  'TREADMILL', 'TREADMILL_WALK', 'INCLINE_RUN', 'INCLINE_WALK',
  'STATIONARY_BIKE', 'SPINNING', 'ASSAULT_BIKE', 'SOULCYCLE', 'LES_MILLS_THE_TRIP', 'AQUA_CYCLING',
  'ELLIPTICAL', 'ROWING_MACHINE', 'STAIRCLIMBER', 'SKI_ERG', 'ROW_HOUSE',
])

/**
 * The types done in one place: a treadmill's run or walk (the incline ones among them), a bike that
 * goes nowhere, and the cardio machines. A climb off the barometer there is drift, and an indoor
 * bike's speed is the machine's own reckoning rather than ground covered.
 */
export function isIndoor(type: string | null): boolean {
  return type !== null && INDOOR.has(type)
}

/** The rates a category can read, each the workout page's figure of that key. */
export type RateKey = 'pace' | 'speed' | 'swimPace'

/**
 * Each rate's unit and the precision it is sent at, the workout page's FIGURES for the three: a pace
 * in whole seconds a kilometre, a speed in metres a second to two decimals (a tenth of a km/h), a
 * swim's pace in whole seconds a 100 m.
 */
export const RATE_FIGURES: Readonly<Record<RateKey, { unit: string, precision: number }>> = {
  pace: { unit: 'seconds_per_km', precision: 0 },
  speed: { unit: 'meters_per_second', precision: 2 },
  swimPace: { unit: 'seconds_per_100m', precision: 0 },
}

/**
 * A session's own average rate as a list row prints it (sessions.ts's sessionRateOf): the figure's
 * key and unit, so a reader words it without knowing the session's category, and the value rounded
 * to that figure's precision.
 */
/**
 * `fromElapsed` is there, and true, only on a rate filled from the phone's own samples
 * (fillFromSamples.ts): distance over the whole span, stops included, since a bare workout has no
 * moving time. Every reader that prints it says so.
 */
export interface SessionRate { key: RateKey, unit: string, value: number, fromElapsed?: true }

/** How the category reads a rate: 'pace' (min/km), 'speed' (km/h), 'swimPace' (min/100 m), or null for none. */
export function rateOf(category: ExerciseCategory): RateKey | null {
  switch (category) {
    case 'run':
    case 'walk':
      return 'pace'
    case 'ride':
      return 'speed'
    case 'swim':
      return 'swimPace'
    default:
      return null
  }
}
