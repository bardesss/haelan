/** In the order a day has them. */
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const
export type Meal = typeof MEALS[number]

export interface NutrientSpec {
  /** Google's name, and the key in a food entry's stored `nutrients`. */
  google: string
  /** The daily metric it is added up into. */
  metric: string
  unit: 'grams' | 'milligrams' | 'micrograms'
  /** Entries hold grams whatever the unit; this turns them into it. */
  perGram: 1 | 1_000 | 1_000_000
  precision: number
}

const PER_GRAM = { grams: 1, milligrams: 1_000, micrograms: 1_000_000 } as const

const inUnit = (unit: NutrientSpec['unit'], precision: number, names: readonly string[]): NutrientSpec[] =>
  names.map((google) => ({
    google,
    // An amount taken in, which the bare name does not say of caffeine.
    metric: google === 'CAFFEINE' ? 'caffeine_intake' : google.toLowerCase(),
    unit,
    perGram: PER_GRAM[unit],
    precision,
  }))

/**
 * Every nutrient a food entry can carry: Google's `nutrient` enum without its unset value, plus
 * TOTAL_FAT. That one is haelan's own key for an entry's `totalFat` field and is not in the enum.
 * `pnpm check:enums` compares the rest with Google's list.
 */
export const NUTRIENTS: readonly NutrientSpec[] = [
  ...inUnit('grams', 0, ['PROTEIN', 'CARBOHYDRATES', 'TOTAL_FAT']),
  ...inUnit('grams', 1, [
    'DIETARY_FIBER', 'SUGAR', 'SATURATED_FAT', 'MONOUNSATURATED_FAT', 'POLYUNSATURATED_FAT',
    'UNSATURATED_FAT', 'TRANS_FAT',
  ]),
  ...inUnit('milligrams', 0, [
    'SODIUM', 'POTASSIUM', 'CALCIUM', 'CHLORIDE', 'CHOLESTEROL', 'MAGNESIUM', 'PHOSPHORUS',
    'CAFFEINE', 'VITAMIN_C',
  ]),
  ...inUnit('milligrams', 1, [
    'IRON', 'ZINC', 'COPPER', 'MANGANESE', 'NIACIN', 'PANTOTHENIC_ACID', 'RIBOFLAVIN', 'THIAMIN',
    'VITAMIN_B6', 'VITAMIN_E',
  ]),
  ...inUnit('micrograms', 1, [
    'BIOTIN', 'CHROMIUM', 'FOLATE', 'FOLIC_ACID', 'IODINE', 'MOLYBDENUM', 'SELENIUM', 'VITAMIN_A',
    'VITAMIN_B12', 'VITAMIN_D', 'VITAMIN_K',
  ]),
]

/**
 * The meal each of Google's meal types counts toward. ANYTIME and MEAL_TYPE_UNSPECIFIED are left
 * out: they name no meal, so such an entry counts in the day's total only.
 */
export const MEAL_OF: Readonly<Record<string, Meal>> = {
  BREAKFAST: 'breakfast',
  LUNCH: 'lunch',
  DINNER: 'dinner',
  BEFORE_BREAKFAST: 'snacks',
  BEFORE_LUNCH: 'snacks',
  BEFORE_DINNER: 'snacks',
  AFTER_DINNER: 'snacks',
  SNACK: 'snacks',
}

/** The meal an entry counts toward, null for one that names none we know. */
export const mealOf = (mealType: string | null): Meal | null =>
  (mealType !== null && Object.hasOwn(MEAL_OF, mealType) ? MEAL_OF[mealType]! : null)

/** Every daily metric that comes from food entries. */
export const FOOD_METRICS: readonly string[] = [
  'nutrition', 'nutrition_breakfast', 'nutrition_lunch', 'nutrition_dinner', 'nutrition_snacks',
  ...NUTRIENTS.map((n) => n.metric),
]
