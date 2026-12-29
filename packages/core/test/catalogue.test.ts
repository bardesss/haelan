import { describe, expect, it } from 'vitest'
import {
  ACTIONS, DATA_TYPES, companionAccepts, dataTypeById, horizonDaysFor, supports,
  INTRADAY_HORIZON_DAYS, USER_HORIZON_CHOICES,
} from '../src/api/catalogue.ts'
import { CONNECTOR_DATA_TYPE } from '../src/api/connectorWorkout.ts'

describe('data type catalogue', () => {
  it('declares every type the v1 pages need', () => {
    const ids = DATA_TYPES.map((t) => t.id)
    for (const required of [
      'steps', 'distance', 'active-minutes', 'active-energy-burned', 'exercise',
      'heart-rate', 'daily-resting-heart-rate', 'heart-rate-variability',
      'oxygen-saturation', 'daily-respiratory-rate', 'sleep', 'weight', 'body-fat',
    ]) expect(ids, required).toContain(required)
  })

  it('uses kebab in the path and snake in the filter, because the API does', () => {
    for (const t of DATA_TYPES) {
      expect(t.id, t.id).not.toMatch(/_/)
      expect(t.filterRoot, t.id).toBe(t.id.replaceAll('-', '_'))
    }
  })

  it('gives the payload key in camel, which is neither of the other two', () => {
    const hr = dataTypeById('heart-rate')
    expect(hr?.payloadKey).toBe('heartRate')
    expect(dataTypeById('daily-resting-heart-rate')?.payloadKey).toBe('dailyRestingHeartRate')
  })

  it('records the filter member measured against the live API, not a guess', () => {
    expect(dataTypeById('steps')?.filterMember).toBe('interval.start_time')
    expect(dataTypeById('heart-rate')?.filterMember).toBe('sample_time.physical_time')
    expect(dataTypeById('daily-resting-heart-rate')?.filterMember).toBe('date')
    expect(dataTypeById('sleep')?.filterMember).toBe('interval.end_time')
    expect(dataTypeById('exercise')?.filterMember).toBe('interval.civil_start_time')
  })

  it('names no filter member for a type that takes no filter', () => {
    // The rollup methods take a civil interval and no filter, so the grammar every list call
    // needs does not apply to these two. A member here would be an assertion nothing measured.
    expect(dataTypeById('total-calories')?.filterMember).toBeNull()
    expect(dataTypeById('floors')?.filterMember).toBeNull()
    for (const t of DATA_TYPES.filter((t) => supports(t, 'list'))) {
      expect(t.filterMember, t.id).not.toBeNull()
    }
  })

  it('records a set of actions, because list and rollUp are neither opposites nor a partition', () => {
    // Measured in probe/findings/rollup-methods.md: steps answers both, sleep answers neither
    // rollup, floors answers reconcile as well. A boolean cannot say any of that.
    expect(supports(dataTypeById('steps')!, 'list')).toBe(true)
    expect(supports(dataTypeById('steps')!, 'dailyRollUp')).toBe(true)
    expect(supports(dataTypeById('sleep')!, 'list')).toBe(true)
    expect(supports(dataTypeById('sleep')!, 'dailyRollUp')).toBe(false)
    expect(supports(dataTypeById('total-calories')!, 'list')).toBe(false)
    expect(supports(dataTypeById('total-calories')!, 'dailyRollUp')).toBe(true)
    expect(supports(dataTypeById('floors')!, 'reconcile')).toBe(true)
  })

  it('gives every type at least one action it can actually be read with', () => {
    // The companion-only types are never read from Google at all, so they have no action either.
    // Neither is the workout a connected app sends.
    // Nor can the four an app may write but not read (catalogue-group-c.test.ts pins those).
    const WRITE_ONLY = ['ovulation-test', 'moods', 'symptoms', 'menstrual-period']
    // food is the last exception: every action here is a windowed date-range read (list) or a
    // civil-interval one (rollUp/dailyRollUp/reconcile), and Food carries no field either shape
    // could be built from. An empty set is what keeps dueJobs (syncState.ts) from ever scheduling
    // a fetch this codebase cannot actually make, rather than declaring an action untrue of it.
    for (const t of DATA_TYPES.filter((t) => t.id !== 'food' && !t.companionOnly && !t.connectorOnly && !WRITE_ONLY.includes(t.id))) {
      expect(t.actions.length, t.id).toBeGreaterThan(0)
      for (const action of t.actions) expect(ACTIONS).toContain(action)
    }
    expect(dataTypeById('food')?.actions).toEqual([])
  })

  it('gives every listable type a target, and a metric when it writes samples', () => {
    for (const t of DATA_TYPES.filter((t) => supports(t, 'list'))) {
      expect(['samples', 'sessions', 'observations'], t.id).toContain(t.target)
      // Only a samples-target type is charted by metric name; sessions and observations types
      // carry their own identity (kind, or a derived family) and leave metric '' on purpose -
      // metricDataType.ts's own DATA_TYPE_BY_METRIC skips a type whose metric is ''.
      if (t.target === 'samples') expect(t.metric, t.id).toBeTruthy()
    }
  })

  it('declares a scope for every type, so a missing grant is a known cause', () => {
    for (const t of DATA_TYPES) expect(t.scope, t.id).toMatch(/^googlehealth\./)
  })

  it('has no duplicate ids', () => {
    expect(new Set(DATA_TYPES.map((t) => t.id)).size).toBe(DATA_TYPES.length)
  })

  it('points hrv value paths at the field the API actually returns', () => {
    expect(dataTypeById('heart-rate-variability')?.valuePath).toBe('rootMeanSquareOfSuccessiveDifferencesMilliseconds')
    expect(dataTypeById('daily-heart-rate-variability')?.valuePath).toBe('averageHeartRateVariabilityMilliseconds')
  })

  it('keeps every mapping-deferred type listable, since it is still fetched and archived', () => {
    // food is the one exception: it is deferred because it has no clock, not because its shape
    // is undecided, so it is never listable in the first place - see the previous test and
    // catalogue.ts's own comment on the entry. It is also the only deferred type today, so the
    // loop below has nothing to check until another type is deferred.
    expect(DATA_TYPES.filter((t) => t.mappingDeferred).map((t) => t.id)).toEqual(['food'])
    for (const t of DATA_TYPES.filter((t) => t.mappingDeferred && t.id !== 'food')) {
      expect(supports(t, 'list'), t.id).toBe(true)
    }
  })

  it('never defers mapping for a session target, which would be meaningless', () => {
    for (const t of DATA_TYPES.filter((t) => t.mappingDeferred)) {
      expect(t.target, t.id).not.toBe('sessions')
    }
  })

  it('declares every type raw, because agg records what we did, not what M2 should do', () => {
    for (const t of DATA_TYPES) expect(t.agg, t.id).toBe('raw')
  })

  it('leaves the downsample triple to the downsampler, so no entry claims an aggregate it never writes', () => {
    for (const t of DATA_TYPES) expect(['min', 'mean', 'max'], t.id).not.toContain(t.agg)
  })
})

describe('the companion-only types', () => {
  // The ids and payload keys end up in archived payloads, so they are pinned here.
  it('are the three body measures Google has no data type for, stored in grams', () => {
    expect(DATA_TYPES.filter((t) => t.companionOnly).map((t) => [t.id, t.payloadKey, t.valuePath, t.metric, t.unit])).toEqual([
      ['lean-body-mass', 'leanBodyMass', 'massGrams', 'lean_mass', 'grams'],
      ['bone-mass', 'boneMass', 'massGrams', 'bone_mass', 'grams'],
      ['body-water-mass', 'bodyWaterMass', 'massGrams', 'body_water', 'grams'],
    ])
  })

  it('differ from weight only in what they are called and in never being fetched', () => {
    const weight = dataTypeById('weight')!
    for (const t of DATA_TYPES.filter((t) => t.companionOnly)) {
      expect(t, t.id).toEqual({
        ...weight, id: t.id, filterRoot: t.filterRoot, payloadKey: t.payloadKey, metric: t.metric,
        valuePath: 'massGrams', actions: [], companionOnly: true,
      })
    }
  })
})

describe('the connector-only type', () => {
  // The id and payload key end up in archived payloads, so they are pinned here.
  it('is the workout a connected app sends, which nothing fetches and no metric belongs to', () => {
    expect(DATA_TYPES.filter((t) => t.connectorOnly).map((t) => t.id)).toEqual(['connector-workout'])
    expect(dataTypeById(CONNECTOR_DATA_TYPE)).toMatchObject({
      payloadKey: 'connectorWorkout', target: 'sessions', metric: '', actions: [], filterMember: null, tier: 'daily',
    })
  })

  it('is refused from the phone app', () => {
    const type = dataTypeById(CONNECTOR_DATA_TYPE)!
    expect(type.companionOnly).toBeUndefined()
    expect(companionAccepts(type)).toBe(false)
  })
})

describe('what the companion app may send', () => {
  it('is every single-table type Google can list, plus the companion-only ones', () => {
    for (const id of ['weight', 'sleep', 'exercise', 'nutrition-log', 'lean-body-mass', 'bone-mass', 'body-water-mass']) {
      expect(companionAccepts(dataTypeById(id)!), id).toBe(true)
    }
  })

  it('is not a type with no clock, no mapping, no list or more than one table', () => {
    for (const id of ['food', 'floors', 'total-calories', 'moods', 'electrocardiogram']) {
      expect(companionAccepts(dataTypeById(id)!), id).toBe(false)
    }
  })
})

describe('backfill horizons', () => {
  it('gives every type a horizon, so the backfill never has to invent one', () => {
    for (const type of DATA_TYPES) {
      for (const days of USER_HORIZON_CHOICES) {
        const horizon = horizonDaysFor(type, days)
        expect(horizon, type.id).toBeGreaterThan(0)
        expect(Number.isInteger(horizon), type.id).toBe(true)
      }
    }
  })

  it('keeps heart rate far shorter than a sparse daily type, because M0 measured why', () => {
    // 37,370 rows and 23 MB of raw JSON per person-day, 95 percent of all rows. Every other
    // type together is under 0.8M rows per person-year. See probe/findings/volume.md.
    //
    // heart-rate no longer compares against steps here: steps turned out to be one of the
    // dense intraday types too (see 'horizon tiers' above) and now shares heart rate's cap, so
    // the two are equal rather than heart rate being shorter. weight is still a genuine daily
    // type, so the comparison against it still demonstrates the cap doing its job.
    expect(horizonDaysFor(dataTypeById('heart-rate')!, 1825))
      .toBeLessThan(horizonDaysFor(dataTypeById('weight')!, 1825))
  })

  it('gives the sparse types years rather than weeks', () => {
    for (const id of ['weight', 'sleep', 'daily-resting-heart-rate']) {
      for (const days of USER_HORIZON_CHOICES) {
        expect(horizonDaysFor(dataTypeById(id)!, days), id).toBeGreaterThanOrEqual(365)
      }
    }
  })
})

describe('horizon tiers', () => {
  it('caps every intraday type at the intraday horizon whatever the operator chose', () => {
    for (const days of USER_HORIZON_CHOICES) {
      for (const type of DATA_TYPES.filter((t) => t.tier === 'intraday')) {
        expect(horizonDaysFor(type, days)).toBe(INTRADAY_HORIZON_DAYS)
      }
    }
  })

  it('gives every daily type exactly what the operator chose', () => {
    for (const days of USER_HORIZON_CHOICES) {
      for (const type of DATA_TYPES.filter((t) => t.tier === 'daily')) {
        expect(horizonDaysFor(type, days)).toBe(days)
      }
    }
  })

  // The measurement this whole change exists for: active-energy-burned is intraday at 932 rows
  // a day and was inheriting the 1825-day default, which is 56 percent of a 1.35 GB projection.
  it('classifies the dense types that were costing the most, not only heart rate', () => {
    const intraday = DATA_TYPES.filter((t) => t.tier === 'intraday').map((t) => t.id).sort()
    expect(intraday).toEqual([
      'active-energy-burned', 'active-minutes', 'active-zone-minutes', 'distance',
      'heart-rate', 'heart-rate-variability', 'oxygen-saturation', 'steps',
    ])
  })

  it('offers one year, two years and five years, defaulting to two', () => {
    expect(USER_HORIZON_CHOICES).toEqual([365, 730, 1825])
    expect(USER_HORIZON_CHOICES).toContain(730)
  })

  it('gives every data type a tier', () => {
    for (const type of DATA_TYPES) expect(['intraday', 'daily']).toContain(type.tier)
  })
})
