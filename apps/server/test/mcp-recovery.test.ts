import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { PersonQuery, createTestDatabase, seedPerson, schema, DERIVATION_VERSION } from '@haelan/core'
import type { TestDatabase } from '@haelan/core'
import { RECOVERY_METRIC_SOURCES } from '@haelan/core/recovery-index'
import { recoveryIndexTool } from '../src/mcp/tools/recovery.ts'

describe('recovery_index tool', () => {
  it('declares the person bound window parameters and nothing else', () => {
    expect(recoveryIndexTool.name).toBe('recovery_index')
    // `inputSchema` is the bare ZodRawShape a tool is declared with (see `Tool` in contract.ts),
    // not a `z.object(...)` instance - so its keys are read directly, the same way
    // mcp-tools.test.ts checks `'sourceId' in t.inputSchema` elsewhere in this suite. The brief's
    // own snippet read `.inputSchema.properties`, which is undefined on this shape.
    expect(Object.keys(recoveryIndexTool.inputSchema).sort()).toEqual(['by', 'from', 'to', 'today'])
  })
})

describe('recovery_index tool, hrvFilled', () => {
  let test: TestDatabase
  beforeEach(() => {
    test = createTestDatabase()
    seedPerson(test.db, 'robin', { displayName: 'Robin', timezone: 'Europe/Amsterdam' })
  })
  afterEach(() => test.cleanup())

  function seedDaily(input: { localDate: string, value: number, metric: string, agg: string }): void {
    test.db.insert(schema.daily).values({
      personId: 'robin', localDate: input.localDate, metric: input.metric, agg: input.agg,
      source: 'merged', value: input.value, coverage: null, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    }).run()
  }

  // A language model reading recovery_index cannot see the dashed line the web app draws for a
  // filled daily_hrv point, and HRV is the only one of the four recovery inputs
  // DEVICE_ROLLED_EQUIVALENT can ever fall back for (packages/core/src/query/personQuery.ts) - the
  // reason this task singles recovery_index out rather than leaving it parked with the other three
  // aggregate tools again. Exercised through the real fallback, the same reason
  // v1-export.test.ts's and mcp-tools.test.ts's own filled cases seed hrv/mean rather than
  // asserting the field in isolation.
  it('counts a daily_hrv day pulled from the intraday fallback among the filled, and a genuine one not', () => {
    seedDaily({ localDate: '2026-08-01', metric: 'hrv', agg: 'mean', value: 42 })
    seedDaily({ localDate: '2026-08-02', metric: 'daily_hrv', agg: 'last', value: 55 })

    const out = recoveryIndexTool.run(new PersonQuery(test.db, 'robin'), {
      from: '2026-08-02', to: '2026-08-02',
    }) as { hrvFilled: { filled: number, of: number } }

    expect(out.hrvFilled).toEqual({ filled: 1, of: 2 })
  })

  it('answers zero filled of zero when there is no HRV history at all', () => {
    const out = recoveryIndexTool.run(new PersonQuery(test.db, 'robin'), {
      from: '2026-08-02', to: '2026-08-02',
    }) as { hrvFilled: { filled: number, of: number } }

    expect(out.hrvFilled).toEqual({ filled: 0, of: 0 })
  })
})

describe('recovery_index tool, by week or month', () => {
  type Answer = { by: string, days: { score: number | null }[], periods: { from: string, to: string, partial: boolean, value: number | null, days: number, of: number }[] }
  let test: TestDatabase
  let q: PersonQuery
  beforeEach(() => {
    test = createTestDatabase()
    seedPerson(test.db, 'robin', { displayName: 'Robin', timezone: 'Europe/Amsterdam' })
    q = new PersonQuery(test.db, 'robin')
    const dates = Array.from({ length: 260 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))
    const rows = dates.flatMap((localDate, i) => RECOVERY_METRIC_SOURCES.map(({ metric, agg }) => ({
      personId: 'robin', localDate, metric, agg, source: 'merged', value: 50 + 4 * Math.sin(i * 0.37), coverage: null, sourceMix: null,
      derivationVersion: DERIVATION_VERSION, updatedAtMs: null,
    })))
    for (let i = 0; i < rows.length; i += 200) test.db.insert(schema.daily).values(rows.slice(i, i + 200)).run()
  })
  afterEach(() => test.cleanup())
  const run = (args: Record<string, string>) => recoveryIndexTool.run(q, args as never) as Answer

  it('answers over 92 days by week unless days are asked for, and up to 92 by day', () => {
    // 1 May to 31 July is 92 days, a Friday to a Friday.
    const days = run({ from: '2026-05-01', to: '2026-07-31' })
    expect([days.by, days.days.length, days.periods]).toEqual(['day', 92, []])
    const weeks = run({ from: '2026-05-01', to: '2026-08-01' })
    expect([weeks.by, weeks.days, weeks.periods.length]).toEqual(['week', [], 14])
    expect(run({ from: '2026-05-01', to: '2026-08-01', by: 'day' }).days).toHaveLength(93)
  })

  it('equals the Recovery page, for a finished month and a running one that today counts in', () => {
    const today = '2026-08-20'
    const { periods } = run({ from: '2026-07-01', to: '2026-08-31', by: 'month', today })
    expect(periods).toHaveLength(2)
    for (const period of periods) {
      const { hero } = q.recoveryPeriod({ range: 'month', anchor: period.from, today })
      expect([period.value, period.days]).toEqual([Math.round(hero.value!), hero.days])
    }
    expect(periods[1]).toMatchObject({ to: today, partial: true, of: 20 })
  })
})
