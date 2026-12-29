import { describe, expect, it } from 'vitest'
import { EXERCISE_TYPES } from '../src/api/enums.ts'
import {
  EXERCISE_CATEGORIES, PLAIN_TYPE, RECORD_CATEGORY_ORDER, countsAsWorkout, countsForDistanceRecords, exerciseCategory, isEndurance, isIndoor, rateOf,
} from '../src/api/exerciseCategory.ts'

describe('the exercise category map', () => {
  it('answers a known category for every enum value', () => {
    expect(EXERCISE_TYPES.length).toBeGreaterThan(350)
    for (const type of EXERCISE_TYPES) expect(EXERCISE_CATEGORIES, type).toContain(exerciseCategory(type))
  })

  // Every member of every non-other category, named. Moving a type to the wrong category, or
  // adding or dropping one, fails here with the type's name; every other enum value must be other.
  const MEMBERS: Record<string, readonly string[]> = {
    run: [
      'CANICROSS', 'INCLINE_RUN', 'RUNNING', 'SKYRUNNING', 'STROLLER_RUN', 'TRACK_AND_FIELD',
      'TRACK_RUN', 'TRAIL_RUN', 'TREADMILL', 'ULTRA_RUNNING',
    ],
    walk: [
      'BACKPACKING', 'DOG_WALKING', 'HIKING', 'INCLINE_WALK', 'NORDIC_WALKING', 'POWER_WALKING',
      'RACE_WALKING', 'RUCKING',
      'STROLLER_WALK', 'TREADMILL_WALK', 'WALKING', 'WALK_WITH_WEIGHTS',
    ],
    ride: [
      'AQUA_CYCLING', 'ASSAULT_BIKE', 'BIKEPACKING', 'BIKING', 'BMX', 'CYCLOCROSS', 'ELECTRIC_BIKE',
      'GRAVEL_BIKING', 'HAND_CYCLING', 'LES_MILLS_THE_TRIP', 'MOUNTAIN_BIKE', 'OUTDOOR_BIKE',
      'SOULCYCLE', 'SPINNING', 'STATIONARY_BIKE', 'TRACK_CYCLING',
    ],
    swim: ['SWIMMING', 'SWIMMING_OPEN_WATER', 'SWIMMING_POOL'],
    strength: [
      'BODY_WEIGHT', 'CALISTHENICS', 'CORE_TRAINING', 'FREE_WEIGHTS', 'FUNCTIONAL_STRENGTH_TRAINING',
      'ISOMETRIC_TRAINING', 'OLYMPIC_WEIGHTLIFTING', 'POWERLIFTING', 'RESISTANCE_BANDS',
      'SANDBAG_TRAINING', 'SLED_PUSH', 'STRENGTH_TRAINING', 'TRX', 'WEIGHTLIFTING',
      'WEIGHT_MACHINES', 'WEIGHTS',
    ],
    cardio: [
      'AEROBIC_WORKOUT', 'BOOTCAMP', 'CARDIO_SCULPT', 'CARDIO_WORKOUT', 'CIRCUIT_TRAINING',
      'CROSSFIT', 'CROSS_TRAINING', 'ELLIPTICAL', 'HIIT', 'INTERVAL_WORKOUT', 'JUMPING_ROPE',
      'ROWING', 'ROWING_MACHINE', 'STAIRCLIMBER', 'STEP_TRAINING', 'TABATA_WORKOUT', 'WORKOUT',
      'BARRYS', 'BATTLE_ROPES', 'BODY_FIT_TRAINING', 'CARDIO_KICKBOXING', 'DANCE_CARDIO',
      'F45_TRAINING', 'HYROX', 'LES_MILLS_BODY_COMBAT', 'OBSTACLE_COURSE_RACING', 'ONE_REBEL',
      'ORANGETHEORY', 'PLYOMETRICS', 'ROW_HOUSE', 'SKI_ERG', 'STEP_AEROBICS', 'STROLLER_FITNESS',
    ],
  }

  it.each(Object.entries(MEMBERS))('%s holds exactly its listed types', (category, members) => {
    const actual = EXERCISE_TYPES.filter((t) => exerciseCategory(t) === category).sort()
    expect(actual).toEqual([...members].sort())
  })

  it('maps every enum value outside those lists to other', () => {
    const listed = new Set(Object.values(MEMBERS).flat())
    for (const t of EXERCISE_TYPES) {
      if (!listed.has(t)) expect(exerciseCategory(t), t).toBe('other')
    }
  })

  it('lists only types the enum declares', () => {
    for (const t of Object.values(MEMBERS).flat()) expect(EXERCISE_TYPES, t).toContain(t)
  })

  it('does not know the two names the old web map invented', () => {
    expect(exerciseCategory('RUNNING_TREADMILL')).toBe('other')
    expect(exerciseCategory('BIKING_STATIONARY')).toBe('other')
  })

  it('falls back for a session with no type', () => {
    expect(exerciseCategory(null)).toBe('other')
  })
})

describe('countsForDistanceRecords', () => {
  it.each(['TREADMILL', 'STATIONARY_BIKE', 'SPINNING', 'ASSAULT_BIKE', 'ELECTRIC_BIKE', 'TREADMILL_WALK', 'SOULCYCLE', 'LES_MILLS_THE_TRIP', 'AQUA_CYCLING'])(
    'excludes %s', (type) => expect(countsForDistanceRecords(type)).toBe(false),
  )

  it.each(['RUNNING', 'TRAIL_RUN', 'TRACK_RUN', 'ULTRA_RUNNING', 'GRAVEL_BIKING', 'TRACK_CYCLING', 'DOG_WALKING', 'INCLINE_RUN', 'WALKING', 'HIKING', 'BIKING', 'MOUNTAIN_BIKE', 'SWIMMING_POOL', 'WEIGHTLIFTING'])(
    'counts %s', (type) => expect(countsForDistanceRecords(type)).toBe(true),
  )

  it('counts a session with no type', () => {
    expect(countsForDistanceRecords(null)).toBe(true)
  })
})

describe('isEndurance', () => {
  it('names every run, walk, ride and swim, and the sports beside them that are nothing else', () => {
    const others = EXERCISE_TYPES.filter((type) => isEndurance(type) && !['run', 'walk', 'ride', 'swim'].includes(exerciseCategory(type)))
    expect(others).toEqual([
      'AQUATHLON', 'BACKCOUNTRY_SKIING', 'BIATHLON', 'CANOEING', 'CROSS_COUNTRY_SKI', 'DRAGON_BOATING', 'DUATHLON',
      'ELLIPTICAL', 'ICE_SKATING', 'KAYAKING', 'ORIENTEERING', 'OUTRIGGER_CANOEING', 'RACING_WHEELCHAIR', 'ROLLERBLADING',
      'ROLLER_SKATING', 'ROLLER_SKIING', 'ROWING', 'ROWING_MACHINE', 'SKATING', 'SKIJORING', 'SKI_ERG', 'SNOWSHOEING',
      'SPEED_SKATING', 'SPLITBOARDING', 'STAIRCLIMBER', 'SURFSKI', 'SWIM_RUN', 'TRIATHLON', 'WATER_JOGGING',
    ])
    for (const type of EXERCISE_TYPES) {
      if (['run', 'walk', 'ride', 'swim'].includes(exerciseCategory(type))) expect(isEndurance(type), type).toBe(true)
    }
  })

  it.each([null, 'WORKOUT', 'CARDIO_WORKOUT', 'HIIT', 'CROSSFIT', 'HYROX', 'ROW_HOUSE', 'JUMPING_ROPE', 'STEP_TRAINING', 'WEIGHTLIFTING', 'SOMETHING_NEW'])('leaves %s open', (type) => {
    expect(isEndurance(type)).toBe(false)
  })
})

describe('isIndoor', () => {
  it.each(['TREADMILL', 'TREADMILL_WALK', 'INCLINE_RUN', 'INCLINE_WALK', 'STATIONARY_BIKE', 'SPINNING', 'ASSAULT_BIKE', 'ELLIPTICAL', 'ROWING_MACHINE', 'STAIRCLIMBER', 'SOULCYCLE', 'LES_MILLS_THE_TRIP', 'AQUA_CYCLING', 'SKI_ERG', 'ROW_HOUSE'])(
    'names %s indoor', (type) => expect(isIndoor(type)).toBe(true),
  )

  // An e-bike is assisted, not indoor: it holds no record, but its climb and speed are real.
  it.each(['RUNNING', 'TRAIL_RUN', 'TRACK_RUN', 'GRAVEL_BIKING', 'TRACK_CYCLING', 'WALKING', 'HIKING', 'BIKING', 'ELECTRIC_BIKE', 'SWIMMING_POOL', 'WEIGHTLIFTING', 'ROWING'])(
    'does not name %s indoor', (type) => expect(isIndoor(type)).toBe(false),
  )

  it('does not name a session with no type indoor', () => {
    expect(isIndoor(null)).toBe(false)
  })
})

describe('rateOf', () => {
  it('reads each category as its own kind of rate', () => {
    expect(rateOf('run')).toBe('pace')
    expect(rateOf('walk')).toBe('pace')
    expect(rateOf('ride')).toBe('speed')
    expect(rateOf('swim')).toBe('swimPace')
    expect(rateOf('strength')).toBeNull()
    expect(rateOf('cardio')).toBeNull()
    expect(rateOf('other')).toBeNull()
  })
})

describe('RECORD_CATEGORY_ORDER', () => {
  it('lists every category once, the sports with distances first', () => {
    expect(RECORD_CATEGORY_ORDER).toEqual(['run', 'ride', 'walk', 'swim', 'strength', 'cardio', 'other'])
    expect([...RECORD_CATEGORY_ORDER].sort()).toEqual([...EXERCISE_CATEGORIES].sort())
  })
})

describe('PLAIN_TYPE', () => {
  it('names a plain type only where one is the category, and each in its own category', () => {
    expect(PLAIN_TYPE).toEqual({ run: 'RUNNING', ride: 'BIKING', walk: 'WALKING', swim: 'SWIMMING', strength: null, cardio: null, other: null })
    for (const [category, type] of Object.entries(PLAIN_TYPE)) {
      if (type !== null) expect(exerciseCategory(type)).toBe(category)
    }
  })
})

describe('countsAsWorkout', () => {
  it('says no for exactly the types that are not exercise', () => {
    expect(EXERCISE_TYPES.filter((type) => !countsAsWorkout(type))).toEqual([
      'CHILDCARE', 'COLD_PLUNGE', 'CONTRAST_THERAPY', 'COOKING', 'DRIVING', 'ESPORTS',
      'GROCERY_SHOPPING', 'LAUNDRY', 'SAUNA', 'SHOWERING', 'STEAM_ROOM', 'TRAIN_TRAVEL',
    ])
  })

  it('counts a session with no type, or one nobody mapped', () => {
    expect(countsAsWorkout(null)).toBe(true)
    expect(countsAsWorkout('SOMETHING_NEW')).toBe(true)
  })
})
