import type { AllTime, MetricRecord, PeriodSum, PeriodTotal, RecordMark, SessionRecordStory } from '../../src/data/useAllTime.js'

/** The person's own day in every Records test, so that no year or "days ago" moves with the clock. */
export const TODAY = '2026-09-06'

/** The response contract's example body: four days of steps and one climb. */
export const ALL_TIME: AllTime = {
  span: { from: '2026-08-30', to: '2026-09-02', days: 4 },
  records: [{
    metric: 'steps', tier: 'merged', localDate: '2026-09-01', value: 10050,
    sourceName: 'Pixel Watch', sourceDefaultName: null, from: '2026-08-30', days: 4,
    history: [
      { localDate: '2026-08-30', value: 9000 }, { localDate: '2026-08-31', value: 10000 }, { localDate: '2026-09-01', value: 10050 },
    ],
    top: [
      { localDate: '2026-09-01', value: 10050 }, { localDate: '2026-08-31', value: 10000 }, { localDate: '2026-08-30', value: 9000 },
    ],
    before: { localDate: '2026-08-31', value: 10000 }, clear: false, isNew: false, yearBest: null, almost: null,
    bars: { size: 1, values: [9000, 10000, 10050, 8000], record: 2 },
  }],
  sessionRecords: [{
    category: 'run', kind: 'most-climb', sessionId: 'c3', localDate: '2026-08-25', exerciseType: 'TRAIL_RUN', value: 309,
    history: [
      { localDate: '2025-09-14', value: 44, sessionId: 'a1' }, { localDate: '2025-10-05', value: 79, sessionId: 'b2' },
      { localDate: '2026-08-25', value: 309, sessionId: 'c3' },
    ],
    top: [
      { localDate: '2026-08-25', value: 309, sessionId: 'c3' }, { localDate: '2025-10-05', value: 79, sessionId: 'b2' },
      { localDate: '2025-09-14', value: 44, sessionId: 'a1' },
    ],
    before: { localDate: '2025-10-05', value: 79, sessionId: 'b2' }, clear: true, isNew: true, yearBest: null, almost: null,
  }],
  newest: { of: 'session', category: 'run', kind: 'most-climb' },
  eddington: { e: 4, from: '2026-08-30', days: 4, nextNeeds: 1, busiest: [10050, 10000, 9000, 8000] },
  milestones: [{ kind: 'first', metric: 'exercise', localDate: '2025-09-14' }],
  totals: [],
}

export const NOTHING: AllTime = {
  span: { from: '', to: '', days: 0 }, records: [], sessionRecords: [], newest: null, eddington: null, milestones: [], totals: [],
}

/** A best day, set once unless `history` says otherwise: its last mark is the record, the one before it what was beaten. */
export function dayRecord(metric: string, marks: RecordMark[], more: Partial<MetricRecord> = {}): MetricRecord {
  const last = marks.at(-1)!
  return {
    metric, tier: 'merged', localDate: last.localDate, value: last.value, sourceName: null, sourceDefaultName: null,
    from: marks[0]!.localDate, days: 235, history: marks, top: [...marks].reverse().slice(0, 3), before: marks.at(-2) ?? null,
    clear: false, isNew: false, yearBest: null, almost: null, bars: { size: 1, values: marks.map((mark) => mark.value), record: marks.length - 1 }, ...more,
  }
}

/** The same for a workout, each mark by a workout of its own, "run-longest-0" and on. */
export function workoutRecord(
  category: SessionRecordStory['category'], kind: SessionRecordStory['kind'], marks: RecordMark[], more: Partial<SessionRecordStory> = {},
): SessionRecordStory {
  const history = marks.map((mark, index) => ({ ...mark, sessionId: `${category}-${kind}-${index}` }))
  const last = history.at(-1)!
  return {
    category, kind, sessionId: last.sessionId, localDate: last.localDate, exerciseType: null, value: last.value,
    history, top: [...history].reverse().slice(0, 3), before: history.at(-2) ?? null, clear: false, isNew: false, yearBest: null, almost: null, ...more,
  }
}

/** The contract's example week: two weeks of steps, the running one the best. */
export const WEEK: PeriodTotal = periodTotal('steps', 'week', [
  { from: '2026-08-24', to: '2026-08-30', value: 58_100, days: 7 }, { from: '2026-08-31', to: '2026-09-06', value: 62_300, days: 7 },
], { perDay: 8900, running: true })

/** A best week or month, over or not as `more` says: its last period is the record. */
export function periodTotal(metric: PeriodTotal['metric'], range: PeriodTotal['range'], sums: PeriodSum[], more: Partial<PeriodTotal> = {}): PeriodTotal {
  const last = sums.at(-1)!
  return {
    metric, range, tier: 'merged', ...last, perDay: Math.round(last.value / last.days), running: false,
    history: sums, top: [...sums].reverse().slice(0, 3), bars: { size: 1, values: sums.map((sum) => sum.value), record: sums.length - 1 },
    since: sums[0]!.from, periods: sums.length, ...more,
  }
}
