// The demo's food log: foods by meal and drinks by the glass, the way somebody logs them who mostly
// keeps it up. Most days are logged, some are not, and now and then a day stops halfway, so the
// Nutrition page has a day to leave out. The foods and their amounts are invented.
import { NUTRIENTS } from '../api/nutrients.ts'

export interface LoggedFood {
  /** Local, as a fraction of the day's hours. The foods of one meal share it. */
  hour: number
  name: string
  mealType: string
  kcal: number
  /** Google's nutrient name to grams, only those the food states. */
  nutrients: Record<string, number>
}
export interface LoggedDrink { hour: number, milliliters: number }

/** Chance of leaving a finished day out of the log. */
const SKIPPED = { weekday: 0.12, weekend: 0.2 }
/** The last days are all logged, so a month that has only just begun has a usual to be held against. */
const RECENT_DAYS = 7
/**
 * The logged days that stop early, counted back from the last one. The recent ones are fixed, so the
 * last week has one and the month before it a few; from PARTLY_FROM on it is one day in
 * PARTLY_EVERY, at a drawn place in each such run of them.
 */
const RECENT_PARTLY = [3, 9, 17, 26] as const
const PARTLY_FROM = 36
const PARTLY_EVERY = 12

/** Everybody's day differs a little from the last, and so does a helping. */
const APPETITE: [number, number] = [1, 1.16]
const HELPING: [number, number] = [0.85, 1.15]
const NO_MEAL_SHARE = 0.12

/** Chance of a day with drinks: apart from the foods, since some people log only those on a busy day. */
const DRINKS = { withFood: 0.92, withoutFood: 0.4 }
const GLASSES: [number, number] = [6, 9]
const GLASS_MILLILITERS = [150, 200, 250, 250, 300, 330] as const
const DRINKS_FROM_HOUR = 7.25
const DRINKS_HOURS = 14.5

/** Protein, carbohydrates and fat in grams, then what else the label states, in the unit NUTRIENTS gives it. */
type Food = readonly [macros: readonly [number, number, number], rest: Readonly<Record<string, number>>]

// A food states what its label would, so some nutrients are missing from many days: vitamin D is
// on the eggs and the salmon only.
const FOODS = {
  'Oatmeal with milk': [[14, 47, 7], { DIETARY_FIBER: 5, SUGAR: 13, SATURATED_FAT: 3.5, SODIUM: 110, POTASSIUM: 420, CALCIUM: 300, MAGNESIUM: 85, IRON: 2.4, CHOLESTEROL: 15 }],
  'Bread with cheese': [[18, 38, 14], { DIETARY_FIBER: 6, SUGAR: 2, SATURATED_FAT: 8.5, SODIUM: 720, POTASSIUM: 210, CALCIUM: 380, MAGNESIUM: 60, IRON: 2, CHOLESTEROL: 40, VITAMIN_B12: 0.8 }],
  'Yoghurt with granola': [[13, 48, 10], { DIETARY_FIBER: 4, SUGAR: 20, SATURATED_FAT: 4, SODIUM: 130, POTASSIUM: 430, CALCIUM: 260, MAGNESIUM: 55, IRON: 1.5, CHOLESTEROL: 14, VITAMIN_B12: 0.7 }],
  'Scrambled eggs': [[15, 2, 13], { SUGAR: 1, SATURATED_FAT: 5, SODIUM: 300, POTASSIUM: 160, CALCIUM: 75, IRON: 1.9, CHOLESTEROL: 380, VITAMIN_B12: 1.1, VITAMIN_D: 2.2 }],
  'Toast with butter': [[5, 30, 8], { DIETARY_FIBER: 2, SUGAR: 2, SATURATED_FAT: 5, SODIUM: 330, POTASSIUM: 70, CALCIUM: 50, IRON: 1.3, CHOLESTEROL: 25 }],
  'Coffee with milk': [[2, 3, 2], { SUGAR: 3, SATURATED_FAT: 1.2, SODIUM: 25, POTASSIUM: 180, CALCIUM: 70, CAFFEINE: 95 }],
  'Orange juice': [[1, 24, 0], { DIETARY_FIBER: 0.5, SUGAR: 20, POTASSIUM: 430, CALCIUM: 25, VITAMIN_C: 80 }],
  Banana: [[1, 27, 0], { DIETARY_FIBER: 3, SUGAR: 14, POTASSIUM: 420, MAGNESIUM: 32, VITAMIN_C: 10 }],
  Blueberries: [[1, 14, 0], { DIETARY_FIBER: 2.4, SUGAR: 10, POTASSIUM: 80, VITAMIN_C: 10 }],
  Apple: [[0, 20, 0], { DIETARY_FIBER: 3.5, SUGAR: 16, POTASSIUM: 170, VITAMIN_C: 7 }],
  Orange: [[1, 17, 0], { DIETARY_FIBER: 3, SUGAR: 12, POTASSIUM: 240, CALCIUM: 55, VITAMIN_C: 70 }],
  'Chicken wrap': [[28, 44, 14], { DIETARY_FIBER: 4, SUGAR: 4, SATURATED_FAT: 5, SODIUM: 820, POTASSIUM: 380, CALCIUM: 120, IRON: 2.2, CHOLESTEROL: 65 }],
  'Tomato soup': [[4, 18, 6], { DIETARY_FIBER: 3, SUGAR: 11, SATURATED_FAT: 1.5, SODIUM: 780, POTASSIUM: 440, VITAMIN_C: 18 }],
  'Grilled cheese sandwich': [[19, 38, 18], { DIETARY_FIBER: 4, SUGAR: 4, SATURATED_FAT: 10, SODIUM: 850, POTASSIUM: 180, CALCIUM: 400, IRON: 2, CHOLESTEROL: 55, VITAMIN_B12: 0.9 }],
  'Lentil soup': [[15, 36, 5], { DIETARY_FIBER: 11, SUGAR: 5, SATURATED_FAT: 1, SODIUM: 690, POTASSIUM: 620, MAGNESIUM: 55, IRON: 4.2, VITAMIN_C: 9 }],
  'Bread roll with butter': [[5, 29, 9], { DIETARY_FIBER: 2, SUGAR: 2, SATURATED_FAT: 5.5, SODIUM: 340, POTASSIUM: 70, IRON: 1.2, CHOLESTEROL: 28 }],
  'Peanut butter sandwich': [[15, 42, 16], { DIETARY_FIBER: 7, SUGAR: 5, SATURATED_FAT: 3.5, SODIUM: 460, POTASSIUM: 390, MAGNESIUM: 95, IRON: 2.1 }],
  'Glass of milk': [[8, 12, 4], { SUGAR: 12, SATURATED_FAT: 2.5, SODIUM: 100, POTASSIUM: 370, CALCIUM: 300, CHOLESTEROL: 15, VITAMIN_B12: 1.1 }],
  'Tuna salad': [[24, 12, 14], { DIETARY_FIBER: 3, SUGAR: 4, SATURATED_FAT: 2.5, SODIUM: 520, POTASSIUM: 420, IRON: 1.6, CHOLESTEROL: 35, VITAMIN_B12: 2.1, VITAMIN_C: 14 }],
  'Hummus sandwich': [[13, 47, 12], { DIETARY_FIBER: 8, SUGAR: 4, SATURATED_FAT: 2, SODIUM: 610, POTASSIUM: 310, MAGNESIUM: 70, IRON: 2.8 }],
  'Spaghetti bolognese': [[34, 82, 19], { DIETARY_FIBER: 7, SUGAR: 11, SATURATED_FAT: 8, SODIUM: 760, POTASSIUM: 820, CALCIUM: 130, MAGNESIUM: 75, IRON: 4.6, CHOLESTEROL: 75, VITAMIN_B12: 2.2, VITAMIN_C: 18 }],
  'Green salad': [[2, 6, 9], { DIETARY_FIBER: 2.5, SUGAR: 3, SATURATED_FAT: 1.3, SODIUM: 160, POTASSIUM: 290, CALCIUM: 40, VITAMIN_C: 20 }],
  'Baked salmon': [[32, 0, 19], { SATURATED_FAT: 4.5, SODIUM: 210, POTASSIUM: 540, MAGNESIUM: 42, CHOLESTEROL: 85, VITAMIN_B12: 4.5, VITAMIN_D: 12 }],
  'Boiled potatoes': [[5, 46, 0], { DIETARY_FIBER: 5, SUGAR: 2, SODIUM: 180, POTASSIUM: 950, MAGNESIUM: 50, IRON: 1.3, VITAMIN_C: 24 }],
  'Broccoli with butter': [[4, 8, 6], { DIETARY_FIBER: 4.5, SUGAR: 3, SATURATED_FAT: 3.5, SODIUM: 130, POTASSIUM: 430, CALCIUM: 65, IRON: 1, CHOLESTEROL: 10, VITAMIN_C: 95 }],
  'Chicken curry': [[34, 18, 19], { DIETARY_FIBER: 4, SUGAR: 8, SATURATED_FAT: 8, SODIUM: 820, POTASSIUM: 640, IRON: 2.4, CHOLESTEROL: 95, VITAMIN_C: 22 }],
  Rice: [[6, 64, 1], { DIETARY_FIBER: 1.5, SODIUM: 10, POTASSIUM: 80, MAGNESIUM: 28, IRON: 0.6 }],
  'Vegetable noodles': [[18, 76, 16], { DIETARY_FIBER: 8, SUGAR: 12, SATURATED_FAT: 3, SODIUM: 1_050, POTASSIUM: 560, CALCIUM: 90, IRON: 3.2, VITAMIN_C: 65 }],
  'Vanilla custard': [[5, 24, 5], { SUGAR: 19, SATURATED_FAT: 3, SODIUM: 85, POTASSIUM: 230, CALCIUM: 180, CHOLESTEROL: 15 }],
  'Pizza margherita': [[31, 94, 25], { DIETARY_FIBER: 6, SUGAR: 9, SATURATED_FAT: 11.5, SODIUM: 1_450, POTASSIUM: 480, CALCIUM: 520, IRON: 4, CHOLESTEROL: 65 }],
  'Mashed potatoes with kale': [[10, 54, 11], { DIETARY_FIBER: 8, SUGAR: 5, SATURATED_FAT: 7, SODIUM: 380, POTASSIUM: 1_100, CALCIUM: 190, MAGNESIUM: 70, IRON: 2.1, CHOLESTEROL: 30, VITAMIN_C: 75 }],
  'Smoked sausage': [[15, 3, 23], { SATURATED_FAT: 9, SODIUM: 900, POTASSIUM: 240, IRON: 1.2, CHOLESTEROL: 62, VITAMIN_B12: 1.3 }],
  'Chili con carne': [[32, 38, 17], { DIETARY_FIBER: 12, SUGAR: 9, SATURATED_FAT: 7, SODIUM: 840, POTASSIUM: 920, MAGNESIUM: 80, IRON: 5.1, CHOLESTEROL: 70, VITAMIN_B12: 2, VITAMIN_C: 28 }],
  'Mixed nuts': [[6, 8, 15], { DIETARY_FIBER: 2.5, SUGAR: 1.5, SATURATED_FAT: 2, SODIUM: 5, POTASSIUM: 200, MAGNESIUM: 68, IRON: 1.1 }],
  'Dark chocolate': [[2, 13, 10], { DIETARY_FIBER: 3, SUGAR: 8, SATURATED_FAT: 6, SODIUM: 5, POTASSIUM: 180, MAGNESIUM: 55, IRON: 2.8, CAFFEINE: 20 }],
  Crisps: [[2, 16, 10], { DIETARY_FIBER: 1.3, SUGAR: 0.5, SATURATED_FAT: 1, SODIUM: 160, POTASSIUM: 330 }],
  'Ginger biscuits': [[2, 22, 6], { DIETARY_FIBER: 0.7, SUGAR: 11, SATURATED_FAT: 3, SODIUM: 110, IRON: 0.8 }],
  'Carrots with hummus': [[4, 14, 9], { DIETARY_FIBER: 5, SUGAR: 5, SATURATED_FAT: 1.3, SODIUM: 260, POTASSIUM: 350, IRON: 1.2, VITAMIN_C: 6 }],
  'Cheese cubes': [[8, 0, 10], { SATURATED_FAT: 6.5, SODIUM: 250, CALCIUM: 240, CHOLESTEROL: 30, VITAMIN_B12: 0.6 }],
  'Apple pie': [[3, 40, 11], { DIETARY_FIBER: 2, SUGAR: 20, SATURATED_FAT: 6, SODIUM: 190, POTASSIUM: 100, CHOLESTEROL: 25 }],
} as const satisfies Record<string, Food>
type FoodName = keyof typeof FOODS
type Plate = readonly FoodName[]

const WEEKDAY_BREAKFASTS: readonly Plate[] = [
  ['Oatmeal with milk', 'Banana', 'Coffee with milk'],
  ['Bread with cheese', 'Coffee with milk'],
  ['Yoghurt with granola', 'Blueberries', 'Coffee with milk'],
]
const WEEKEND_BREAKFASTS: readonly Plate[] = [
  ['Scrambled eggs', 'Toast with butter', 'Coffee with milk'],
  ['Bread with cheese', 'Orange juice', 'Coffee with milk'],
]
const LUNCHES: readonly Plate[] = [
  ['Chicken wrap', 'Apple'],
  ['Tomato soup', 'Grilled cheese sandwich'],
  ['Lentil soup', 'Bread roll with butter'],
  ['Peanut butter sandwich', 'Glass of milk'],
  ['Tuna salad', 'Bread roll with butter'],
  ['Hummus sandwich', 'Orange'],
]
const DINNERS: readonly Plate[] = [
  ['Spaghetti bolognese', 'Green salad'],
  ['Baked salmon', 'Boiled potatoes', 'Broccoli with butter'],
  ['Chicken curry', 'Rice'],
  ['Vegetable noodles', 'Vanilla custard'],
  ['Pizza margherita', 'Green salad'],
  ['Mashed potatoes with kale', 'Smoked sausage'],
  ['Chili con carne', 'Rice'],
]
const SNACKS: readonly Plate[] = [
  ['Apple'], ['Banana'], ['Mixed nuts'], ['Dark chocolate'], ['Crisps'], ['Ginger biscuits'],
  ['Carrots with hummus'], ['Cheese cubes'], ['Apple pie'], ['Coffee with milk'],
]
/** The three moments for a snack, as [hour, chance, Google's meal type]. */
const SNACK_TIMES = [[10.5, 0.55, 'SNACK'], [15.5, 0.9, 'SNACK'], [20.5, 0.75, 'AFTER_DINNER']] as const

const range = (rand: () => number, [min, max]: readonly [number, number]): number => min + rand() * (max - min)
const indexIn = (rand: () => number, items: readonly unknown[]): number => Math.floor(rand() * items.length)
const isWeekend = (weekday: number): boolean => weekday === 0 || weekday === 6
/** To the minute, up to a quarter of an hour either side. */
const around = (rand: () => number, hour: number): number => Math.round((hour + range(rand, [-0.25, 0.25])) * 60) / 60

/** One more decimal than the page prints, in the nutrient's own unit, then grams as an entry holds them. */
const GRAMS_OF = new Map(NUTRIENTS.map(({ google, perGram, precision }) => {
  const step = 10 ** (precision + 1)
  return [google, (amount: number): number => Math.round(amount * step) / (step * perGram)]
}))

function loggedFood(name: FoodName, helping: number, hour: number, mealType: string): LoggedFood {
  const [[protein, carbs, fat], rest] = FOODS[name] as Food
  const nutrients = Object.fromEntries(
    Object.entries({ PROTEIN: protein, CARBOHYDRATES: carbs, TOTAL_FAT: fat, ...rest })
      .map(([google, amount]) => [google, GRAMS_OF.get(google)!(amount * helping)]),
  )
  // Worked out from the macros, so the page's shares and its calories are of the same food.
  const kcal = Math.round(4 * nutrients.PROTEIN! + 4 * nutrients.CARBOHYDRATES! + 9 * nutrients.TOTAL_FAT!)
  return { hour, name, mealType, kcal, nutrients }
}

/** The foods of each day, given its weekday (Sunday 0): none on a day nobody logged. */
export function foodLogOf(weekdays: readonly number[], rand: () => number): LoggedFood[][] {
  const logged = weekdays.map((weekday, i) => {
    const skipped = rand() < (isWeekend(weekday) ? SKIPPED.weekend : SKIPPED.weekday)
    return i >= weekdays.length - RECENT_DAYS || !skipped
  })
  const partly = partlyDays(logged, rand)
  // Never the same plate twice running, meal by meal.
  const last = new Map<readonly Plate[], number>()
  const plateFrom = (plates: readonly Plate[]): Plate => {
    let index = indexIn(rand, plates)
    if (index === last.get(plates)) index = (index + 1) % plates.length
    last.set(plates, index)
    return plates[index]!
  }

  return weekdays.map((weekday, i) => {
    if (!logged[i]) return []
    const weekend = isWeekend(weekday)
    const appetite = range(rand, APPETITE)
    const foods: LoggedFood[] = []
    const eat = (plate: Plate, hour: number, mealType: string): void => {
      const at = around(rand, hour)
      for (const name of plate) foods.push(loggedFood(name, appetite * range(rand, HELPING), at, mealType))
    }
    eat(plateFrom(weekend ? WEEKEND_BREAKFASTS : WEEKDAY_BREAKFASTS), weekend ? 9 : 7.75, 'BREAKFAST')
    if (partly.has(i)) return foods
    eat(plateFrom(LUNCHES), 12.75, 'LUNCH')
    eat(plateFrom(DINNERS), 18.5, 'DINNER')
    for (const [hour, chance, mealType] of SNACK_TIMES) {
      if (rand() < chance) eat(plateFrom(SNACKS), hour, rand() < NO_MEAL_SHARE ? 'ANYTIME' : mealType)
    }
    return foods.sort((a, b) => a.hour - b.hour)
  })
}

/** Which logged days stop after breakfast, never the last one: that is still being logged. */
function partlyDays(logged: readonly boolean[], rand: () => number): Set<number> {
  const back = logged.flatMap((yes, i) => (yes ? [i] : [])).reverse()
  const at: number[] = [...RECENT_PARTLY]
  for (let from = PARTLY_FROM; from < back.length; from += PARTLY_EVERY) at.push(from + Math.floor(rand() * PARTLY_EVERY))
  return new Set(at.filter((n) => n < back.length).map((n) => back[n]!))
}

/** The drinks of each day: none on a day nobody logged any. The last day always has some. */
export function drinksOf(days: readonly { foods: boolean }[], rand: () => number): LoggedDrink[][] {
  return days.map(({ foods }, i) => {
    const skipped = rand() >= (foods ? DRINKS.withFood : DRINKS.withoutFood)
    if (skipped && i !== days.length - 1) return []
    const glasses = Math.floor(range(rand, [GLASSES[0], GLASSES[1] + 1]))
    const apart = DRINKS_HOURS / glasses
    return Array.from({ length: glasses }, (_, k) => ({
      // Each in its own stretch of the day and short of the next, so no two share a moment.
      hour: Math.round((DRINKS_FROM_HOUR + (k + rand() * 0.8) * apart) * 60) / 60,
      milliliters: GLASS_MILLILITERS[indexIn(rand, GLASS_MILLILITERS)]!,
    }))
  })
}
