// A running month, day 23 of December 2026: 13 weigh-ins going down 0.8 kg, more than usual for this person.
// Made by core's readWeightPeriod and the route's rounding over generated readings from 2024-12-01 (a weigh-in
// and a body fat every other day); no household figures. `satisfies` holds it to the wire type.
import type { BodyFigure, WeightPeriodData } from '../../src/data/periodTypes.js'

const MONTH = {
  period: {"range":"month","from":"2026-12-01","to":"2026-12-31","today":"2026-12-23","periodDays":31,"daysSoFar":23,"partial":true},
  measured: true,
  weight: {
    ...{"metric":"weight","unit":"grams","value":84700,"lastDate":"2026-12-23","change":-800,"since":null,"direction":"down","reason":null,"stale":false},
    points: [{"localDate":"2026-12-01","reading":85400,"line":85500,"restart":false},{"localDate":"2026-12-02","reading":85300,"line":85500,"restart":false},{"localDate":"2026-12-04","reading":85300,"line":85400,"restart":false},{"localDate":"2026-12-06","reading":85100,"line":85400,"restart":false},{"localDate":"2026-12-08","reading":85000,"line":85300,"restart":false},{"localDate":"2026-12-10","reading":85100,"line":85300,"restart":false},{"localDate":"2026-12-12","reading":84900,"line":85200,"restart":false},{"localDate":"2026-12-14","reading":84900,"line":85200,"restart":false},{"localDate":"2026-12-16","reading":84600,"line":85100,"restart":false},{"localDate":"2026-12-18","reading":84500,"line":85000,"restart":false},{"localDate":"2026-12-20","reading":84400,"line":84900,"restart":false},{"localDate":"2026-12-22","reading":84300,"line":84800,"restart":false},{"localDate":"2026-12-23","reading":84400,"line":84700,"restart":false}],
  },
  usual: {"low":-200,"high":300,"window":{"unit":"month","count":12,"from":"2025-12-01","to":"2026-11-30"},"periods":12,"standing":"more"},
  usualReason: null,
  yearAgo: {
    line: 85100,
    change: 300,
    points: [{"localDate":"2025-12-01","reading":84700,"line":84800,"restart":false},{"localDate":"2025-12-03","reading":84700,"line":84800,"restart":false},{"localDate":"2025-12-05","reading":84700,"line":84700,"restart":false},{"localDate":"2025-12-07","reading":84900,"line":84800,"restart":false},{"localDate":"2025-12-09","reading":84800,"line":84800,"restart":false},{"localDate":"2025-12-11","reading":85000,"line":84800,"restart":false},{"localDate":"2025-12-13","reading":84900,"line":84800,"restart":false},{"localDate":"2025-12-15","reading":85200,"line":84900,"restart":false},{"localDate":"2025-12-17","reading":85200,"line":85000,"restart":false},{"localDate":"2025-12-19","reading":85200,"line":85000,"restart":false},{"localDate":"2025-12-21","reading":85300,"line":85100,"restart":false},{"localDate":"2025-12-23","reading":85200,"line":85100,"restart":false},{"localDate":"2025-12-25","reading":85400,"line":85100,"restart":false},{"localDate":"2025-12-27","reading":85500,"line":85200,"restart":false},{"localDate":"2025-12-29","reading":85400,"line":85200,"restart":false},{"localDate":"2025-12-31","reading":85600,"line":85300,"restart":false}],
  },
  last: {"localDate":"2026-12-23","value":84400},
  parts: [
    {
      ...{"metric":"body_fat","unit":"percent","value":28.4,"lastDate":"2026-12-23","change":-1.4,"since":null,"direction":"down","reason":null,"stale":false},
      points: [{"localDate":"2026-12-01","reading":29.6,"line":29.8,"restart":false},{"localDate":"2026-12-02","reading":29.7,"line":29.8,"restart":false},{"localDate":"2026-12-04","reading":29.3,"line":29.7,"restart":false},{"localDate":"2026-12-06","reading":29.1,"line":29.6,"restart":false},{"localDate":"2026-12-08","reading":29.1,"line":29.5,"restart":false},{"localDate":"2026-12-10","reading":29.1,"line":29.4,"restart":false},{"localDate":"2026-12-12","reading":28.7,"line":29.3,"restart":false},{"localDate":"2026-12-14","reading":28.7,"line":29.2,"restart":false},{"localDate":"2026-12-16","reading":28.3,"line":29,"restart":false},{"localDate":"2026-12-18","reading":28,"line":28.8,"restart":false},{"localDate":"2026-12-20","reading":28,"line":28.7,"restart":false},{"localDate":"2026-12-22","reading":27.7,"line":28.5,"restart":false},{"localDate":"2026-12-23","reading":27.9,"line":28.4,"restart":false}],
    },
    {
      ...{"metric":"fat_mass","unit":"grams","value":24100,"lastDate":"2026-12-23","change":-1400,"since":null,"direction":"down","reason":null,"stale":false},
      points: [{"localDate":"2026-12-01","reading":25300,"line":25500,"restart":false},{"localDate":"2026-12-02","reading":25300,"line":25400,"restart":false},{"localDate":"2026-12-04","reading":25000,"line":25400,"restart":false},{"localDate":"2026-12-06","reading":24800,"line":25300,"restart":false},{"localDate":"2026-12-08","reading":24700,"line":25200,"restart":false},{"localDate":"2026-12-10","reading":24800,"line":25100,"restart":false},{"localDate":"2026-12-12","reading":24400,"line":25000,"restart":false},{"localDate":"2026-12-14","reading":24400,"line":24900,"restart":false},{"localDate":"2026-12-16","reading":23900,"line":24700,"restart":false},{"localDate":"2026-12-18","reading":23700,"line":24500,"restart":false},{"localDate":"2026-12-20","reading":23600,"line":24300,"restart":false},{"localDate":"2026-12-22","reading":23400,"line":24200,"restart":false},{"localDate":"2026-12-23","reading":23500,"line":24100,"restart":false}],
    },
    {
      ...{"metric":"rest_mass","unit":"grams","value":60600,"lastDate":"2026-12-23","change":600,"since":null,"direction":"up","reason":null,"stale":false},
      points: [{"localDate":"2026-12-01","reading":60100,"line":60000,"restart":false},{"localDate":"2026-12-02","reading":60000,"line":60000,"restart":false},{"localDate":"2026-12-04","reading":60300,"line":60100,"restart":false},{"localDate":"2026-12-06","reading":60300,"line":60100,"restart":false},{"localDate":"2026-12-08","reading":60300,"line":60200,"restart":false},{"localDate":"2026-12-10","reading":60300,"line":60200,"restart":false},{"localDate":"2026-12-12","reading":60500,"line":60200,"restart":false},{"localDate":"2026-12-14","reading":60500,"line":60300,"restart":false},{"localDate":"2026-12-16","reading":60700,"line":60400,"restart":false},{"localDate":"2026-12-18","reading":60800,"line":60500,"restart":false},{"localDate":"2026-12-20","reading":60800,"line":60500,"restart":false},{"localDate":"2026-12-22","reading":60900,"line":60600,"restart":false},{"localDate":"2026-12-23","reading":60900,"line":60600,"restart":false}],
    },
  ],
  months: [
    {"month":"2024-12","mean":84400,"readings":16},
    {"month":"2025-01","mean":84400,"readings":16},
    {"month":"2025-02","mean":84300,"readings":14},
    {"month":"2025-03","mean":84200,"readings":16},
    {"month":"2025-04","mean":84400,"readings":15},
    {"month":"2025-05","mean":84600,"readings":16},
    {"month":"2025-06","mean":84500,"readings":15},
    {"month":"2025-07","mean":84600,"readings":16},
    {"month":"2025-08","mean":84700,"readings":16},
    {"month":"2025-09","mean":84700,"readings":15},
    {"month":"2025-10","mean":84500,"readings":16},
    {"month":"2025-11","mean":84900,"readings":15},
    {"month":"2025-12","mean":85100,"readings":16},
    {"month":"2026-01","mean":85000,"readings":16},
    {"month":"2026-02","mean":84900,"readings":14},
    {"month":"2026-03","mean":84900,"readings":16},
    {"month":"2026-04","mean":85000,"readings":15},
    {"month":"2026-05","mean":85200,"readings":16},
    {"month":"2026-06","mean":85100,"readings":15},
    {"month":"2026-07","mean":85300,"readings":16},
    {"month":"2026-08","mean":85400,"readings":16},
    {"month":"2026-09","mean":85300,"readings":15},
    {"month":"2026-10","mean":85200,"readings":16},
    {"month":"2026-11","mean":85600,"readings":15},
    {"month":"2026-12","mean":84900,"readings":13},
  ],
  highest: {"month":"2026-11","mean":85600},
  lowest: {"month":"2025-03","mean":84200},
  readings: [
    {"localDate":"2026-12-23","weight":84400,"bodyFat":27.9,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-22","weight":84300,"bodyFat":27.7,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-20","weight":84400,"bodyFat":28,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-18","weight":84500,"bodyFat":28,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-16","weight":84600,"bodyFat":28.3,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-14","weight":84900,"bodyFat":28.7,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-12","weight":84900,"bodyFat":28.7,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-10","weight":85100,"bodyFat":29.1,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-08","weight":85000,"bodyFat":29.1,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-06","weight":85100,"bodyFat":29.1,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-04","weight":85300,"bodyFat":29.3,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-02","weight":85300,"bodyFat":29.7,"excludedBy":null,"bodyFatExcludedBy":null},
    {"localDate":"2026-12-01","weight":85400,"bodyFat":29.6,"excludedBy":null,"bodyFatExcludedBy":null},
  ],
  method: {"smoothingDays":10,"gapDays":30,"swingDays":90,"minSurprises":8,"minMonthReadings":3},
} satisfies WeightPeriodData

/** The parts as they are with a scale app that sends its own masses: lean mass takes the place of the rest. */
export function scaleParts(): BodyFigure[] {
  const [percent, fat, rest] = structuredClone(MONTH.parts) as BodyFigure[]
  const mass = (metric: BodyFigure['metric'], share: number, change: number, direction: BodyFigure['direction']): BodyFigure => {
    const grams = (value: number) => Math.round(value * share / 100) * 100
    return {
      ...rest!, metric, value: grams(rest!.value), change, direction,
      points: rest!.points.map((point) => ({ ...point, reading: grams(point.reading), line: grams(point.line) })),
    }
  }
  return [percent!, fat!, mass('lean_mass', 0.985, 600, 'up'), mass('body_water', 0.7, 400, 'up'), mass('bone_mass', 0.056, 0, 'steady')]
}

/** A fresh copy each time, with a test's own fields over it. */
export function weightPeriod(overrides: Partial<WeightPeriodData> = {}): WeightPeriodData {
  return { ...structuredClone(MONTH), ...overrides }
}
