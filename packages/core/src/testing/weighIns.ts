// The demo's irregular weigh-ins: not every morning, with the swings a bathroom scale shows around
// a weight that itself moves slowly, and body fat on most of them.

export interface WeighIn { grams: number, bodyFat: number | null }
/** The masses a scale app sends beside a weigh-in, in grams. */
export interface ScaleMasses { lean: number, water: number, bone: number }

/** Chance of stepping on the scale on any morning, and the longest it is left outside the break. */
const SHARE = 0.55
const LONGEST_WAIT_DAYS = 8
const FAT_SHARE = 0.8

/** One break from weighing, a fifth into the span, left out of a span too short to hold it early. */
const GAP_DAYS = 34
const GAP_AT = 0.19

/**
 * The true weight against the start, as [share of the span, grams]: a slow gain, most of it over the
 * break, then a level spring. Over the last DIET_DAYS a diet comes off on top, so the recent weeks
 * have a direction to show.
 */
const COURSE = [[0, 0], [0.2, 300], [0.3, 1_600], [0.6, 1_100], [1, 1_400]] as const
const DIET_DAYS = 45
const DIET_GRAMS_PER_DAY = 50

const SWING_GRAMS = 500
const FAT_SWING = 0.4
/** The share of a change in weight that is fat. */
const FAT_OF_CHANGE = 0.7

/** The scale's lean mass falls this far short of the weight less the fat, so the two never add up as printed. */
const LEAN_SHORT_GRAMS = 900
const WATER_OF_LEAN = 0.69
const MASS_SWING_GRAMS = 200
const BONE_SWING_GRAMS = 50

function courseAt(share: number): number {
  const next = COURSE.findIndex(([at]) => at >= share)
  if (next <= 0) return COURSE[0][1]
  const [fromAt, from] = COURSE[next - 1]!
  const [toAt, to] = COURSE[next]!
  return from + (to - from) * (share - fromAt) / (toAt - fromAt)
}

/** One entry per day of the span, null on a day without a weigh-in. */
export function irregularWeighIns(days: number, rand: () => number): (WeighIn | null)[] {
  const swing = (size: number): number => (rand() * 2 - 1) * size
  const startGrams = 78_000 + rand() * 8_000
  const startFat = 20 + rand() * 4
  const gapFrom = Math.floor(days * GAP_AT)
  const gapTo = gapFrom + GAP_DAYS <= days / 2 ? gapFrom + GAP_DAYS : gapFrom

  // From the first day on a span shorter than the diet, which would otherwise start with days of it behind it.
  const dietFrom = Math.max(0, days - DIET_DAYS)

  let wander = 0
  let waited = LONGEST_WAIT_DAYS
  return Array.from({ length: days }, (_, i) => {
    // Pulled back towards the course, so it strays a few hundred grams and never runs off.
    wander = wander * 0.95 + swing(70)
    const trueGrams = startGrams + courseAt(i / days) + wander
      - Math.max(0, i - dietFrom) * DIET_GRAMS_PER_DAY
    if (i >= gapFrom && i < gapTo) return null
    waited += 1
    if (rand() >= SHARE && waited < LONGEST_WAIT_DAYS) return null
    waited = 0

    const grams = Math.round((trueGrams + swing(SWING_GRAMS)) / 100) * 100
    if (rand() >= FAT_SHARE) return { grams, bodyFat: null }
    const fatGrams = startGrams * startFat / 100 + (trueGrams - startGrams) * FAT_OF_CHANGE
    return { grams, bodyFat: Math.round((100 * fatGrams / trueGrams + swing(FAT_SWING)) * 10) / 10 }
  })
}

/** The scale's masses for each weigh-in with body fat, null on every other day. */
export function scaleMassesOf(weighIns: readonly (WeighIn | null)[], rand: () => number): (ScaleMasses | null)[] {
  const swing = (size: number): number => (rand() * 2 - 1) * size
  const toStep = (grams: number): number => Math.round(grams / 100) * 100
  const boneGrams = 3_300 + rand() * 400
  return weighIns.map((weighIn) => {
    if (weighIn === null || weighIn.bodyFat === null) return null
    const lean = weighIn.grams * (1 - weighIn.bodyFat / 100) - LEAN_SHORT_GRAMS + swing(MASS_SWING_GRAMS)
    return {
      lean: toStep(lean),
      water: toStep(lean * WATER_OF_LEAN + swing(MASS_SWING_GRAMS)),
      bone: toStep(boneGrams + swing(BONE_SWING_GRAMS)),
    }
  })
}
