import type { ActivityDay } from '../src/data/useActivityDay.js'
import type { PageFigure } from '../src/data/useNightPage.js'
import { GLANCE_TODAY } from './glanceFixture.js'

const figure = (over: Partial<PageFigure>): PageFigure => ({
  metric: 'distance', value: null, unit: 'millimeters', precision: 0, direction: 'up',
  baseline: null, standing: null, judged: null, strip: null, ...over,
})

/** A day still running: 4.2 km, 310 kcal and 22 zone minutes so far, none of them judged. */
export function activityDayBody(over: { distance?: Partial<PageFigure>, activeEnergy?: Partial<PageFigure>, zoneMinutes?: ActivityDay['zoneMinutes'], localDate?: string } = {}): ActivityDay {
  return {
    localDate: over.localDate ?? GLANCE_TODAY, today: GLANCE_TODAY,
    distance: figure({ value: 4_210_000, baseline: { center: 7e6, low: 6e6, high: 8e6, thin: false }, ...over.distance }),
    activeEnergy: figure({ metric: 'active_energy', unit: 'kcal', value: 310, baseline: { center: 500, low: 450, high: 550, thin: false }, ...over.activeEnergy }),
    zoneMinutes: over.zoneMinutes === undefined ? { fatBurn: 8, cardio: 10, peak: 4 } : over.zoneMinutes,
  }
}
