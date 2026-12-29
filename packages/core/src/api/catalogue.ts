import type { SampleAgg } from '../db/schema/derived.ts'

// The filterable member differs per type across five shapes. The discovery document documents the
// patterns ({interval_data_type}.interval.start_time, {sample_data_type}.sample_time.physical_time,
// {daily_summary_data_type}.date, and sleep.interval.end_time as a sleep specific case), which an
// earlier version of this comment said it did not; four of the five values below match one of those
// patterns. The fifth has no documented counterpart and is noted where it appears. Every value here
// was measured against the live API in M0; see probe/findings/field-map.md.
export const FILTER_MEMBERS = [
  'interval.start_time',
  'sample_time.physical_time',
  'date',
  'interval.end_time',
  'interval.civil_start_time', // no documented counterpart; measured against the live API, not published
] as const
export type FilterMember = (typeof FILTER_MEMBERS)[number]

export type MappingTarget = 'samples' | 'sessions' | 'observations'

export type TypeTier = 'intraday' | 'daily'

/**
 * A type whose payload carries a dimension a flat sample row cannot hold. Rather than a column,
 * the dimension goes into the metric name, so each value becomes an ordinary metric with an
 * ordinary rollup. `arrayPath` is set when the values arrive as an array inside one point, and
 * left unset when each value is its own point.
 *
 * `metricByKey` is exhaustive on purpose. A key it does not name is skipped rather than turned
 * into a metric no catalogue entry describes; the enum sets are in probe/findings/field-map.md.
 */
export interface SubDimension {
  arrayPath?: string
  keyPath: string
  valuePath: string
  metricByKey: Readonly<Record<string, string>>
  /**
   * The value is the interval's own length rather than a leaf read through `valuePath`. Exists
   * because some enum-keyed types (an activity period keyed by its kind, say) carry no numeric
   * field at all - the interval itself is the only measurement.
   */
  durationMinutes?: true
}

export const ACTIONS = ['list', 'rollUp', 'dailyRollUp', 'reconcile'] as const
export type Action = (typeof ACTIONS)[number]

export interface DataType {
  /** Kebab case, as it appears in the URL path. */
  id: string
  /** Snake case, as the filter parser demands. Rejects the camel form outright. */
  filterRoot: string
  /** Camel case, as it appears in the response body. */
  payloadKey: string
  /**
   * Which member a `list` filter is built on. Null for a type that answers no `list` at all:
   * the rollup methods take a civil interval and no filter, and probe/findings/rollup-methods.md
   * records that the filter grammar does not apply to them. A member named here for a type that
   * has none is an assertion nothing measured.
   */
  filterMember: FilterMember | null
  /**
   * Read actions observed to work for this type: `probe/findings/rollup-methods.md`, from the
   * `allowed_actions` metadata the API returns when it refuses one. An action's absence here
   * means it has not been probed, not that the API refuses it. `list` and `rollUp` are neither
   * opposites nor a partition, which is why this is a set and not the boolean it replaced.
   */
  actions: readonly Action[]
  scope: string
  target: MappingTarget
  /** Our name for the thing, which is not always Google's. */
  metric: string
  agg: SampleAgg
  unit: string
  /** Path within the payload object to the raw value, dotted. */
  valuePath: string
  /** Written per minute rather than per sample. Only heart rate needs it today. */
  downsampleToMinute: boolean
  /**
   * Which horizon this type walks to. Intraday types report many times a day and are capped;
   * daily types are one row a day, so five years of them is a rounding error on disk.
   */
  tier: TypeTier
  /**
   * Not mapped to tier 2. Set when a type's shape is not yet confirmed against a real payload, so
   * a valuePath would be a guess; such a type is still fetched and archived. Only `food` has it
   * now, for a reason of its own: see its entry.
   */
  mappingDeferred?: true
  /** Set when a dimension in the payload becomes part of the metric name instead of a column. */
  subDimension?: SubDimension
  /**
   * The value is the interval's own length rather than a `valuePath` read. Exists because four
   * of the sixteen types the catalogue is missing carry no other field - sedentary-period has
   * nothing but an interval - so the idea is expressed once here instead of once per type.
   */
  durationMinutes?: true
  /**
   * Extra tables the same payload also writes to, beyond `target`. Empty for every type today:
   * three catalogue entries sharing one `payloadKey` was the alternative and was rejected, since
   * each would get its own `sync_state` row and fetch independently, tripling API calls and
   * archive writes for one dataset. Exists for Task 8's ECG payload, which writes a session, a
   * sample and an observation from a single fetch. Each mapper's own-target guard reads this
   * ("target is mine, or `alsoTargets` includes mine") so a type can name a foreign mapper
   * without that mapper refusing it as ConfigError.
   */
  alsoTargets?: readonly MappingTarget[]
  /**
   * True when the document's filter grammar for this type supports only `>=`, with no upper
   * bound and no `AND`. Documented for electrocardiogram alone: "Session start time (ECG
   * specific): Pattern: electrocardiogram.interval.start_time - Supported comparison operators:
   * >=", and "Only filtering by start time is supported for ECG." buildFilter (client.ts) reads
   * this to drop the `< end` clause it emits for every other type. The cost is that each window
   * then returns everything from its start rather than a bounded slice - acceptable here because
   * an ECG is a handful of readings a year, not a dense type, and MAX_PAGES still bounds a
   * runaway; a 400 on every fetch is the worse failure.
   */
  filterLowerBoundOnly?: true
  /**
   * Google has no such data type, so only the phone app can send it. `actions` is empty, which is
   * what keeps every Google path away from it; this flag is what tells it apart from `food`, whose
   * `actions` are empty because it has no clock, and from the write-only types of Group C.
   * `scope` and `filterMember` are never used for it.
   */
  companionOnly?: true
  /**
   * Only an app connected through a connector token can send it. Kept apart from `companionOnly`,
   * which would let the phone's ingest route accept the type. As there, `actions` is empty and
   * `scope` and `filterMember` are never used.
   */
  connectorOnly?: true
}

// agg records how we computed the row, not how a rollup should combine it. A value the source
// reported is raw; only downsampleToMinute produces min, mean and max. Which aggregates are
// meaningful for a metric belongs to M2's metric catalogue, which is where a rollup asks.

const ACTIVITY = 'googlehealth.activity_and_fitness.readonly'
const METRICS = 'googlehealth.health_metrics_and_measurements.readonly'
const SLEEP = 'googlehealth.sleep.readonly'
const ECG = 'googlehealth.ecg.readonly'
const IRN = 'googlehealth.irn.readonly'
const NUTRITION = 'googlehealth.nutrition.readonly'
// The three most sensitive categories, each confirmed on the console's Data Access page on
// 2026-09-08 with Google's own description - and each absent from the discovery document's
// `auth.oauth2.scopes` block when it was read two days earlier, which is why that block is not
// treated as a list of what exists. A re-read on 2026-09-08 found the document had grown from 18
// scopes to 21 and now names all three; `googlehealth.nutrition.readonly` is still missing from it
// and still real. The document corrects itself, so its silence dates rather than disproves.
//
// Real, and still not requested (oauth.ts): every type under them is one Google lets an app write
// but not read. See Group C.
const REPRODUCTIVE = 'googlehealth.reproductive_health.readonly'
const SYMPTOMS = 'googlehealth.logged_symptoms.readonly'
const MINDFULNESS = 'googlehealth.mindfulness.readonly'

/**
 * The cap on types that report many times a day. Cost is density multiplied by horizon, and
 * measuring 29 days of one person's real data put active-energy-burned at 932 rows a day
 * against a 1825-day horizon: 759 MB, 56 percent of a 1.35 GB projection. Heart rate was capped
 * for being densest per day; these four were never capped at all.
 *
 * The cap itself is a storage choice, not a limit the API imposes: a live account measured
 * intraday heart rate at full resolution across all 209 days it has existed, with no thinning by
 * age, so 365 was chosen to give a year of minute-level history while still bounding disk. At the
 * 2-year default horizon this costs 1.05 GB per person, up from 0.26 GB at the old 90-day cap.
 */
export const INTRADAY_HORIZON_DAYS = 365
export const USER_HORIZON_CHOICES = [365, 730, 1825] as const
export const DEFAULT_USER_HORIZON_DAYS = 730

/**
 * The only place either horizon is read. Status, the backfill walk and the wizard all resolve
 * through this, so the number on screen cannot diverge from the number being walked.
 */
export function horizonDaysFor(type: DataType, userHorizonDays: number): number {
  return type.tier === 'intraday' ? INTRADAY_HORIZON_DAYS : userHorizonDays
}

const listable = (
  id: string, payloadKey: string, filterMember: FilterMember | null, scope: string,
  metric: string, unit: string, valuePath: string,
  extra: Partial<DataType> = {},
): DataType => ({
  id,
  filterRoot: id.replaceAll('-', '_'),
  payloadKey,
  filterMember,
  actions: ['list'],
  scope,
  target: 'samples',
  metric,
  agg: 'raw',
  unit,
  valuePath,
  downsampleToMinute: false,
  tier: 'daily',
  ...extra,
})

export const DATA_TYPES: readonly DataType[] = [
  listable('steps', 'steps', 'interval.start_time', ACTIVITY, 'steps', 'count', 'count', { tier: 'intraday', actions: ['list', 'dailyRollUp'] }),
  listable('distance', 'distance', 'interval.start_time', ACTIVITY, 'distance', 'millimeters', 'millimeters', { tier: 'intraday' }),
  // Sub-dimension: activity level. The payload holds an array,
  // activeMinutes.activeMinutesByActivityLevel[], one point per level per interval, which a
  // flat sample row cannot resolve, so the level goes into the metric name instead.
  listable('active-minutes', 'activeMinutes', 'interval.start_time', ACTIVITY, 'active_minutes', 'minutes', '', {
    tier: 'intraday',
    subDimension: {
      arrayPath: 'activeMinutesByActivityLevel',
      keyPath: 'activityLevel',
      valuePath: 'activeMinutes',
      metricByKey: {
        LIGHT: 'active_minutes_light',
        MODERATE: 'active_minutes_moderate',
        VIGOROUS: 'active_minutes_vigorous',
      },
    },
  }),
  // Sub-dimension: heart rate zone. One metric per zone is what makes each of them an ordinary
  // metric with an ordinary rollup, same as the activity level above. The natural key collision
  // this deferral originally feared was measured on this branch and does not occur: no interval
  // in the sample carried more than one zone, per probe/findings/field-map.md.
  // The unit is 'active_zone_minutes', not 'minutes', and the difference is measured rather than
  // pedantic: probe/findings/activity-minute-overlap.md found valuePath's number is a score, not a
  // duration. A fat burn minute is worth 1 and a cardio or peak minute is worth 2, with no
  // exception across the sampled points, so summing this metric counts a wearer's clock minutes
  // twice for two of the three zones. That doubling is Fitbit's own Active Zone Minutes and is
  // what their app reports, so the number is kept and the unit stops calling it minutes.
  listable('active-zone-minutes', 'activeZoneMinutes', 'interval.start_time', ACTIVITY, 'active_zone_minutes', 'active_zone_minutes', '', {
    tier: 'intraday',
    subDimension: {
      keyPath: 'heartRateZone',
      valuePath: 'activeZoneMinutes',
      metricByKey: {
        FAT_BURN: 'active_zone_minutes_fat_burn',
        CARDIO: 'active_zone_minutes_cardio',
        PEAK: 'active_zone_minutes_peak',
      },
    },
  }),
  listable('active-energy-burned', 'activeEnergyBurned', 'interval.start_time', ACTIVITY, 'active_energy', 'kcal', 'kcal', { tier: 'intraday' }),

  listable('heart-rate', 'heartRate', 'sample_time.physical_time', METRICS, 'heart_rate', 'bpm', 'beatsPerMinute', { downsampleToMinute: true, tier: 'intraday', actions: ['list', 'dailyRollUp'] }),
  listable('heart-rate-variability', 'heartRateVariability', 'sample_time.physical_time', METRICS, 'hrv', 'milliseconds', 'rootMeanSquareOfSuccessiveDifferencesMilliseconds', { tier: 'intraday' }),
  listable('oxygen-saturation', 'oxygenSaturation', 'sample_time.physical_time', METRICS, 'spo2', 'percent', 'percentage', { tier: 'intraday' }),
  listable('weight', 'weight', 'sample_time.physical_time', METRICS, 'weight', 'grams', 'weightGrams'),
  listable('body-fat', 'bodyFat', 'sample_time.physical_time', METRICS, 'body_fat', 'percent', 'percentage'),
  // Google's data type list has none of these three. The ids and payload keys are ours, and they
  // are fixed: the phone's uploads are archived under them.
  listable('lean-body-mass', 'leanBodyMass', 'sample_time.physical_time', METRICS, 'lean_mass', 'grams', 'massGrams', { actions: [], companionOnly: true }),
  listable('bone-mass', 'boneMass', 'sample_time.physical_time', METRICS, 'bone_mass', 'grams', 'massGrams', { actions: [], companionOnly: true }),
  listable('body-water-mass', 'bodyWaterMass', 'sample_time.physical_time', METRICS, 'body_water', 'grams', 'massGrams', { actions: [], companionOnly: true }),

  // Group A: five ordinary scalars added to close the catalogue gap behind the v4 discovery
  // document. Measured 2026-09-06 against Height, CoreBodyTemperature, BloodGlucose, RunVO2Max
  // and Altitude; see .superpowers/sdd/2026-09-06-catalogue-catches-up/api-schemas.md. Each is a
  // number with a unit at an instant or over an interval - exactly what samples and mapSamples
  // already handle, so no new field or mechanism was needed, only five more listable() calls.
  // heightMillimeters and gainMillimeters are declared `string` in the schema (int64-as-string,
  // same convention as heart rate's beatsPerMinute); parseNumeric already accepts that shape.
  listable('height', 'height', 'sample_time.physical_time', METRICS, 'height', 'millimeters', 'heightMillimeters'),
  // measurementLocation (armpit, ear, forehead, ...) is context on the reading, not a metric of
  // its own - same reasoning as the four blood glucose context fields immediately below.
  listable('core-body-temperature', 'coreBodyTemperature', 'sample_time.physical_time', METRICS, 'core_body_temperature', 'celsius', 'temperatureCelsius'),
  // Blood glucose carries four context enums on the reading itself - mealType, measurementTiming,
  // specimen and measurementSource - describing how and when the sample was taken. None becomes
  // a metric: a reading's meal context is a fact about that reading, and splitting on any of them
  // would produce four or five sparse series where a household has one number to look at.
  listable('blood-glucose', 'bloodGlucose', 'sample_time.physical_time', METRICS, 'blood_glucose', 'mg_dl', 'bloodGlucoseMilligramsPerDeciliter'),
  listable('run-vo2-max', 'runVo2Max', 'sample_time.physical_time', METRICS, 'run_vo2_max', 'ml_kg_min', 'runVo2Max'),
  // interval.start_time, not interval.end_time: an altitude gain belongs to when the climb
  // began, unlike sleep (which is filed at its end - the one documented exception).
  listable('altitude', 'altitude', 'interval.start_time', ACTIVITY, 'altitude_gain', 'millimeters', 'gainMillimeters'),

  // Group B: four interval types, measured 2026-09-06 against SedentaryPeriod, ActivityLevel,
  // TimeInHeartRateZone and SwimLengthsData; see the same api-schemas.md as Group A. All four
  // carry an ObservationTimeInterval and nothing else that identifies when the row belongs -
  // filterMember is interval.start_time for the same reason distance and altitude use it. Three
  // of the four have no value field at all: the interval itself is the only measurement, which is
  // what `durationMinutes` (Task 1's parseIntervalMinutes) exists for - do not go looking for a
  // valuePath here, there was never one to find.
  //
  // sedentary-period has nothing to split on, so it is an ordinary duration type.
  listable('sedentary-period', 'sedentaryPeriod', 'interval.start_time', ACTIVITY, 'sedentary_minutes', 'minutes', '', {
    durationMinutes: true,
  }),
  // activity-level splits on activityLevelType the same way active-minutes splits on
  // activityLevel: one metric per level, value is the interval's own length. The enum's
  // UNSPECIFIED member is deliberately left unnamed - an unspecified level is not a level, and
  // naming it would produce a metric meaning "we do not know", which mapSamples' skip-unnamed-key
  // behaviour (see SubDimension's own doc comment) is exactly the right response to.
  listable('activity-level', 'activityLevel', 'interval.start_time', ACTIVITY, 'activity_level', 'minutes', '', {
    subDimension: {
      keyPath: 'activityLevelType',
      valuePath: '',
      durationMinutes: true,
      metricByKey: {
        SEDENTARY: 'activity_level_sedentary_minutes',
        LIGHTLY_ACTIVE: 'activity_level_lightly_active_minutes',
        MODERATELY_ACTIVE: 'activity_level_moderately_active_minutes',
        VERY_ACTIVE: 'activity_level_very_active_minutes',
      },
    },
  }),
  // time-in-heart-rate-zone splits on heartRateZoneType the same way active-zone-minutes splits
  // on heartRateZone, but the zone vocabulary here is Google's newer four-value one (LIGHT,
  // MODERATE, VIGOROUS, PEAK), not active-zone-minutes' three-value FAT_BURN/CARDIO/PEAK - the two
  // types are not the same zones under different names, so their metrics are kept separate rather
  // than merged. HEART_RATE_ZONE_TYPE_UNSPECIFIED is left unnamed for the same reason as above.
  listable('time-in-heart-rate-zone', 'timeInHeartRateZone', 'interval.start_time', ACTIVITY, 'time_in_heart_rate_zone', 'minutes', '', {
    subDimension: {
      keyPath: 'heartRateZoneType',
      valuePath: '',
      durationMinutes: true,
      metricByKey: {
        LIGHT: 'time_in_heart_rate_zone_light_minutes',
        MODERATE: 'time_in_heart_rate_zone_moderate_minutes',
        VIGOROUS: 'time_in_heart_rate_zone_vigorous_minutes',
        PEAK: 'time_in_heart_rate_zone_peak_minutes',
      },
    },
  }),
  // swim-lengths-data is the exception in its own group: strokeCount is a real value (int64 as
  // string, same convention parseNumeric already accepts everywhere else), not a duration, so it
  // does not get durationMinutes. The split is still on an enum, swimStrokeType, so it still goes
  // through subDimension - a count sub-dimension looks the same as a duration one except for which
  // leaf is read. SWIM_STROKE_TYPE_UNSPECIFIED is left unnamed for the same reason as above.
  listable('swim-lengths-data', 'swimLengthsData', 'interval.start_time', ACTIVITY, 'swim_lengths', 'count', '', {
    subDimension: {
      keyPath: 'swimStrokeType',
      valuePath: 'strokeCount',
      metricByKey: {
        FREESTYLE: 'swim_lengths_freestyle_strokes',
        BACKSTROKE: 'swim_lengths_backstroke_strokes',
        BREASTSTROKE: 'swim_lengths_breaststroke_strokes',
        BUTTERFLY: 'swim_lengths_butterfly_strokes',
      },
    },
  }),

  listable('daily-resting-heart-rate', 'dailyRestingHeartRate', 'date', METRICS, 'resting_heart_rate', 'bpm', 'beatsPerMinute', { actions: ['list', 'reconcile'] }),
  // averageHeartRateVariabilityMilliseconds is the day's overall figure. A deep-sleep-only
  // variant also exists, deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds, and was
  // deliberately not chosen: daily_hrv means the whole day, and the deep sleep field would
  // quietly answer a narrower question.
  listable('daily-heart-rate-variability', 'dailyHeartRateVariability', 'date', METRICS, 'daily_hrv', 'milliseconds', 'averageHeartRateVariabilityMilliseconds'),
  listable('daily-oxygen-saturation', 'dailyOxygenSaturation', 'date', METRICS, 'daily_spo2', 'percent', 'averagePercentage'),
  listable('daily-respiratory-rate', 'dailyRespiratoryRate', 'date', METRICS, 'respiratory_rate', 'breaths_per_minute', 'breathsPerMinute'),

  listable('sleep', 'sleep', 'interval.end_time', SLEEP, 'sleep', 'session', '', { target: 'sessions', actions: ['list', 'reconcile'] }),
  listable('exercise', 'exercise', 'interval.civil_start_time', ACTIVITY, 'exercise', 'session', '', { target: 'sessions' }),

  listable('hydration-log', 'hydrationLog', 'interval.civil_start_time', NUTRITION, 'hydration', 'milliliters', 'amountConsumed.milliliters'),
  // Each logged food is a session rather than samples: the foods of one meal can share a start,
  // and a second sample of one metric, source and millisecond overwrites the first. mapFood.ts
  // reads the payload, whose fields come from the v4 schema (revision 20261217) and not from a real
  // entry: the probed household has logged none (0 points in probe/findings/field-map.md). The
  // metric is a placeholder like sleep's; a day's figures are FOOD_METRICS in nutrients.ts.
  listable('nutrition-log', 'nutritionLog', 'interval.civil_start_time', NUTRITION, 'nutrition_log', 'session', '', { target: 'sessions' }),

  // food replaces the group D the spec described, which named the wrong type: the spec expected
  // Food to carry the macronutrients and map to samples, but Food has no time field at all - no
  // sampleTime, no interval, measured 2026-09-06 against the schema in
  // .superpowers/sdd/2026-09-06-catalogue-catches-up/api-schemas.md. It is a food *definition* -
  // displayName, brand, accessLevel, servings, nutrients and three energy figures - not an
  // occurrence of eating one, and nothing without a clock can become a dated row. mappingDeferred
  // here is therefore permanent, not a placeholder for later design work: there is no future
  // payload shape that gives this type a clock. It is declared but never
  // fetched - see the actions note below - and kept rather than left out of the catalogue entirely
  // because NutritionLog.food references a Food by name, and the entry is the record of what that
  // reference points at and why nothing resolves it yet.
  // food-measurement-unit, a pure global lookup table with no per-person data point at all, is
  // excluded outright rather than deferred - it is a different kind of thing than either of these.
  //
  // filterMember is null and actions is empty rather than ['list']: every list call this codebase
  // makes is a windowed date-range fetch (buildFilter in client.ts), and there is no field here to
  // build that window from. Declaring 'list' anyway would not fetch anything - it would throw the
  // moment sync actually tried. dueJobs (syncState.ts) skips a type with no actions, so this entry
  // is catalogued and scoped without being scheduled, which is the honest state until food gets a
  // fetch-by-reference path of its own - out of scope here.
  //
  // metric and unit exist only to satisfy metrics.test.ts's completeness guard over every
  // samples-target entry (mapSamples needs target: 'samples' to return [] rather than throw for a
  // deferred type, per its own ConfigError guard) - mapSamples' mappingDeferred check returns
  // before either is ever read.
  listable('food', 'food', null, NUTRITION, 'food', 'kcal', '', { actions: [], mappingDeferred: true }),

  // Group F: six data types named by neither the release notes nor the drift check - the drift
  // check sees only rollup-capable types named in prose. Measured 2026-09-06 against VO2Max,
  // DailyVo2Max, BasalEnergyBurned, DailySleepTemperatureDerivations,
  // RespiratoryRateSleepSummary and DailyHeartRateZones; see
  // .superpowers/sdd/2026-09-06-catalogue-catches-up/task-11-brief.md for the measured
  // payloadKey/clock/value/unit table this group is built from.
  //
  // vo2-max is the generic, unqualified reading, so it takes the bare metric name 'vo2_max' -
  // the same convention as hrv/daily_hrv and spo2/daily_spo2. run-vo2-max, the running-specific
  // reading, is qualified instead ('run_vo2_max'); daily-vo2-max's civil-date summary follows the
  // daily_ prefix convention. Three VO2 max types now exist (from running, a general measurement,
  // and a daily summary) and each needs a name a reader can tell apart.
  listable('vo2-max', 'vo2Max', 'sample_time.physical_time', METRICS, 'vo2_max', 'ml_kg_min', 'vo2Max'),
  listable('daily-vo2-max', 'dailyVo2Max', 'date', METRICS, 'daily_vo2_max', 'ml_kg_min', 'vo2Max'),
  // interval.start_time, the same convention active-energy-burned and altitude use.
  listable('basal-energy-burned', 'basalEnergyBurned', 'interval.start_time', ACTIVITY, 'basal_energy', 'kcal', 'kcal'),
  // DailySleepTemperatureDerivations also carries baselineTemperatureCelsius (the 30-day
  // baseline) and relativeNightlyStddev30dCelsius (that baseline's spread). nightlyTemperature
  // Celsius is the night's own figure and is mapped for the same reason
  // daily-heart-rate-variability picks the whole-night HRV over its deep-sleep-only variant: the
  // other two fields would quietly answer a narrower question than "this night's temperature".
  listable('daily-sleep-temperature-derivations', 'dailySleepTemperatureDerivations', 'date', SLEEP, 'sleep_temperature', 'celsius', 'nightlyTemperatureCelsius'),
  // RespiratoryRateSleepSummary also carries remSleepStats, deepSleepStats and lightSleepStats,
  // each shaped like fullSleepStats. fullSleepStats.breathsPerMinute is the whole night's figure
  // and is mapped for the same reason as above; the three stage-only variants are archived, not
  // mapped. The metric cannot be named respiratory_rate - daily-respiratory-rate already owns it.
  listable('respiratory-rate-sleep-summary', 'respiratoryRateSleepSummary', 'sample_time.physical_time', SLEEP, 'sleep_respiratory_rate', 'breaths_per_minute', 'fullSleepStats.breathsPerMinute'),
  // Sub-dimension: heart rate zone ceiling. heartRateZones[] holds
  // {heartRateZoneType, minBeatsPerMinute, maxBeatsPerMinute}, both declared `string` in the
  // schema (int64-as-string, same convention parseNumeric already accepts everywhere else).
  // Only maxBeatsPerMinute is mapped: minBeatsPerMinute is archived rather than given its own
  // metric, because one zone's floor is the previous zone's ceiling - mapping both would
  // double-count the same boundary under two names. This is a threshold the day's zones were
  // computed with, not a measurement, so the metric names say so (_max_bpm) rather than reading
  // like a reading of anything. HEART_RATE_ZONE_TYPE_UNSPECIFIED is left unnamed for the same
  // reason as time-in-heart-rate-zone above.
  listable('daily-heart-rate-zones', 'dailyHeartRateZones', 'date', ACTIVITY, 'daily_heart_rate_zones', 'bpm', '', {
    subDimension: {
      arrayPath: 'heartRateZones',
      keyPath: 'heartRateZoneType',
      valuePath: 'maxBeatsPerMinute',
      metricByKey: {
        LIGHT: 'heart_rate_zone_light_max_bpm',
        MODERATE: 'heart_rate_zone_moderate_max_bpm',
        VIGOROUS: 'heart_rate_zone_vigorous_max_bpm',
        PEAK: 'heart_rate_zone_peak_max_bpm',
      },
    },
  }),

  // Rejects list, and takes no filter at all: see filterMember above. Measured request and
  // response shapes: probe/findings/rollup-methods.md.
  {
    ...listable('total-calories', 'totalCalories', null, ACTIVITY, 'total_calories', 'kcal', 'kcalSum'),
    actions: ['rollUp', 'dailyRollUp'],
  },
  {
    ...listable('floors', 'floors', null, ACTIVITY, 'floors', 'count', 'countSum'),
    actions: ['rollUp', 'dailyRollUp', 'reconcile'],
  },

  // Group C: five categorical types, target: 'observations' rather than 'samples' - a reading is
  // a category (an enum spelling, or nothing at all), not a number, so the samples table's
  // numeric value column is the wrong home for it. Measured 2026-09-06 against OvulationTest,
  // Moods, Symptoms, MenstrualPeriod and IrregularRhythmNotification; see
  // .superpowers/sdd/2026-09-06-catalogue-catches-up/api-schemas.md. metric and unit are left
  // empty - the placeholder listable() would otherwise require - because mapObservations never
  // reads them and metricDataType.ts's own DATA_TYPE_BY_METRIC skips a type whose metric is ''.
  //
  // REPRODUCTIVE, SYMPTOMS, MINDFULNESS and IRN are declared above; this group was briefly cut to
  // IRN alone on the reasoning that the other three have no readonly scope, which was wrong the
  // same way NUTRITION's absence from auth.oauth2.scopes was wrong - all three are on the
  // console's Data Access page with Google's own description, confirmed 2026-09-08.
  //
  // A scope that exists turned out not to mean a type that can be read. On 2026-12-24 a live
  // account answered 400 for the first four: "List is not supported for data type moods, but the
  // following actions are supported: create, update, batchDelete", and Google's data types page
  // lists the same three operations for each. Their actions are therefore empty, which keeps
  // every Google path away from them. The entries stay so that an archive or an observation
  // already naming one of these types still replays.
  listable('ovulation-test', 'ovulationTest', 'sample_time.physical_time', REPRODUCTIVE, '', '', 'result', { target: 'observations', actions: [] }),
  // moods carries valences[] alongside moods[], a parallel array over the same instant. Only
  // moods[] becomes a row; pairing a mood with its valence is a second decision nothing has asked
  // for yet, so valences stays archived rather than guessed at - see mapObservations.ts.
  listable('moods', 'moods', 'sample_time.physical_time', MINDFULNESS, '', '', 'moods', { target: 'observations', actions: [] }),
  listable('symptoms', 'symptoms', 'sample_time.physical_time', SYMPTOMS, '', '', 'symptoms', { target: 'observations', actions: [] }),
  // interval.start_time, the same convention every other interval type but sleep uses. notes is
  // archived rather than stored: nothing has asked this table to hold free text yet.
  listable('menstrual-period', 'menstrualPeriod', 'interval.start_time', REPRODUCTIVE, '', '', '', { target: 'observations', actions: [] }),
  // alertWindows[] and medicalDeviceInfo are archived rather than stored, for the same reason
  // notes is above - this type's own interval is the only thing mapObservations reads from it.
  //
  // filterMember is interval.civil_start_time, not interval.start_time. IRN is a session data
  // type - the discovery document says "Data for points in the irregular-rhythm-notification
  // session data type collection" - and its interval is a SessionTimeInterval, so it takes the
  // document's own quoted pattern for a session: "Session civil start time (Excluding Sleep and
  // ECG): {session_data_type}.interval.civil_start_time". interval.start_time is the pattern for
  // an *interval* data type, which IRN is not; that mismatch shipped once (this branch's own
  // history) and would 400 every fetch. exercise and hydration-log, the other SessionTimeInterval
  // types, already use civil_start_time; sleep and electrocardiogram are the document's two named
  // exceptions, not IRN.
  listable('irregular-rhythm-notification', 'irregularRhythmNotification', 'interval.civil_start_time', IRN, '', '', '', { target: 'observations' }),

  // Group E: electrocardiogram, the one type that maps three ways from a single payload.
  // Electrocardiogram declares a SessionTimeInterval - the same interval shape
  // irregular-rhythm-notification uses immediately above - and its own description calls it "an
  // ECG measurement session", which is why target is 'sessions' rather than 'samples'.
  //
  // filterMember is interval.start_time, not interval.civil_start_time - and unlike IRN just
  // above, that is not a mistake. The document names ECG as its own explicit exception to the
  // session civil-start-time pattern: "Session start time (ECG specific): Pattern:
  // electrocardiogram.interval.start_time", the same way it names sleep as the exception for
  // interval.end_time. Do not read this entry as following IRN's precedent, or copy its value
  // onto a future session type without checking the document names that type as an exception
  // too - IRN's own filterMember was wrong for exactly that reason.
  //
  // alsoTargets sends the same point on to two more mappers: mapSamples writes beatsPerMinuteAvg
  // (this entry's own metric/unit/valuePath exist to serve that write - mapSessions reads none of
  // them), and mapObservations writes resultClassification (mapObservations.ts's own SPEC_BY_ID
  // overrides its valuePath for 'electrocardiogram', since this entry's valuePath already names a different
  // leaf for mapSamples to read).
  //
  // waveformSamples[], samplingFrequencyHertz, millivoltsScalingFactor, leadNumber and
  // medicalDeviceInfo are archived in the raw payload and deliberately never read by any mapper:
  // a thirty-second trace at the declared sampling frequency is thousands of points, nothing in
  // this app draws one, and writing it into samples would multiply the largest table in the
  // database for a chart that does not exist.
  // The id is `electrocardiogram`, not `ecg`, and the difference is a 404 rather than a preference:
  // `id` is the URL path segment (`/users/me/dataTypes/{id}/dataPoints`) and the root of every
  // filter member, and the discovery document names the collection explicitly - "Data for points in
  // the `electrocardiogram` session data type collection". The scope is `googlehealth.ecg.readonly`
  // and the session kind is 'ecg'; neither is the data type's own name.
  listable('electrocardiogram', 'electrocardiogram', 'interval.start_time', ECG, 'ecg_heart_rate', 'bpm', 'beatsPerMinuteAvg', {
    target: 'sessions',
    alsoTargets: ['samples', 'observations'],
    // See filterLowerBoundOnly's own doc comment: the document supports only `>=` for ECG, no
    // upper bound and no AND, which is a narrower grammar than every other listable type gets.
    filterLowerBoundOnly: true,
  }),
  // A connected app's workout with its sets (connectorWorkout.ts). `metric` is empty because any
  // name here would be claimed by this type in metricDataType.ts, and `exercise` is Google's.
  listable('connector-workout', 'connectorWorkout', null, ACTIVITY, '', '', '', {
    target: 'sessions', actions: [], connectorOnly: true,
  }),
]

/** The types whose entries are removed here once they are deleted in Google Health. */
export const DELETION_CHECKED_TYPES: ReadonlySet<string> = new Set([
  'nutrition-log', 'hydration-log', 'exercise', 'sleep', 'weight', 'body-fat', 'height',
])

const BY_ID = new Map(DATA_TYPES.map((t) => [t.id, t]))

export function dataTypeById(id: string): DataType | undefined {
  return BY_ID.get(id)
}

export function supports(t: DataType, action: Action): boolean {
  return t.actions.includes(action)
}

/**
 * Whether the phone app may send this type. The one place that decides it: ingest refuses by it and
 * the cursors answer lists by it, so the app never gets a cursor for a type ingest would refuse.
 *
 * A type that fans out to more than one table is refused because the companion writers each fill
 * one, and would drop the rest while answering 200.
 */
export function companionAccepts(t: DataType): boolean {
  return (supports(t, 'list') || t.companionOnly === true)
    && !t.mappingDeferred
    && (t.target === 'samples' || t.target === 'sessions')
    && (t.alsoTargets?.length ?? 0) === 0
}
