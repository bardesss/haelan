import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import en from '../src/i18n/en.json' with { type: 'json' }
import nl from '../src/i18n/nl.json' with { type: 'json' }
import { SEED_KINDS } from '@haelan/core/event-kinds'
import { dataTypeForMetric } from '@haelan/core/metric-data-type'
import { METRICS } from '@haelan/core/metrics'
import { metricName } from '../src/data/metricName.js'
import type { Translate } from '../src/format.js'

// A key present in one catalogue and missing from the other renders as the raw key to whoever
// chose that language. This catches the missing half; nothing here can catch a wrong translation,
// and the M3 spec's risk 4 records that.
function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => paths(child, prefix === '' ? key : `${prefix}.${key}`))
}

describe('the message catalogues', () => {
  it('carry exactly the same keys in both languages', () => {
    expect(paths(nl).sort()).toEqual(paths(en).sort())
  })

  // A pin comparing dashboard.sleepStages.basis with sleep.sleepStages.basis stood here. It went in
  // M9b with the key itself: the glance draws its hypnogram with Sleep's own chart label and, as its
  // screen-reader-only description, Sleep's own sleep.sleepStages.basis, so there is no second
  // wording left to drift from Sleep's.

  // One Dutch word per concept, not three. The moment of waking appeared as "wektijd" on a tile
  // label, "waaktijd" in the schedule basis beside it and "Ontwaakt" in that chart's own column
  // header. "Waaktijd" is the one that had to go regardless of consistency: it reads as time spent
  // awake, which is not what a bed and wake schedule states. The redesign's term table
  // (pages/detail/PATTERNS.md) then settled the rest: the test below pins it.
  it('use one Dutch word for the moment of waking', () => {
    for (const path of paths(nl)) {
      const value = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], nl)
      expect(String(value).toLowerCase(), path).not.toContain('waaktijd')
    }
  })

  // The term table in pages/detail/PATTERNS.md: bed and wake are named one way wherever they
  // appear, a schedule's columns and a hypnogram's bed marker included (Naar bed / Bedtime,
  // Wakker geworden / Wake time), so a reader never meets "Woke" beside "Wake time".
  it('name bed and wake by the term table wherever they appear', () => {
    for (const catalogue of [en, nl]) {
      const bed = catalogue.glance.sleep.bed
      const woke = catalogue.glance.sleep.woke
      expect(catalogue.charts.columns.toBed).toBe(bed)
      expect(catalogue.charts.columns.woke).toBe(woke)
      expect(catalogue.common.bedLabel).toBe(`${bed} {{time}}`)
      expect(catalogue.sleep.night.week.variability.startsWith(`${bed} `)).toBe(true)
      expect(catalogue.sleep.night.week.variabilityUsual.startsWith(`${bed} `)).toBe(true)
    }
    expect([en.glance.sleep.bed, en.glance.sleep.woke, nl.glance.sleep.bed, nl.glance.sleep.woke])
      .toEqual(['Bedtime', 'Wake time', 'Naar bed', 'Wakker geworden'])
  })

  // Keyed on SEED_KINDS rather than on the two catalogues: a seed kind missing from both passes the
  // parity check above, and every chip and label that looks the kind up then prints the raw key.
  it('translate every seed kind in both languages', () => {
    for (const [locale, catalogue] of [['en', en], ['nl', nl]] as const) {
      const kinds = catalogue.annotate.event.kinds as Record<string, string>
      for (const kind of SEED_KINDS) expect(kinds[kind], `${locale}: annotate.event.kinds.${kind}`).toBeTypeOf('string')
    }
  })

  // Keyed on the metrics for the same reason, and each name its own: folate and folic acid are two
  // nutrients, and a list naming both alike would not say which is which.
  it('name every food and drink metric in both languages, no two alike', () => {
    const metrics = Object.keys(METRICS)
      .filter((metric) => ['nutrition-log', 'hydration-log'].includes(dataTypeForMetric(metric) ?? ''))
    expect(metrics).toContain('nutrition_breakfast')
    for (const [locale, catalogue] of [['en', en], ['nl', nl]] as const) {
      const names = catalogue.records.metric as Record<string, string>
      for (const metric of metrics) expect(names[metric], `${locale}: records.metric.${metric}`).toBeTypeOf('string')
      expect(new Set(Object.values(names)).size, locale).toBe(Object.keys(names).length)
    }
  })

  // The corrections list in Settings names whatever a correction was written for, through the API too.
  // `food` is no reading: nothing ever stores one.
  it('name every metric a correction can be about in both languages, no two alike', () => {
    const metrics = Object.keys(METRICS).filter((metric) => metric !== 'food')
    for (const [locale, catalogue] of [['en', en], ['nl', nl]] as const) {
      const t = (key: string) => {
        const value = key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], catalogue)
        return typeof value === 'string' ? value : key
      }
      const names = metrics.map((metric) => metricName(t as Translate, metric))
      expect(metrics.filter((metric, i) => names[i] === metric), locale).toEqual([])
      expect(names.filter((name, i) => names.indexOf(name) !== i), locale).toEqual([])
    }
  })

  it('leave no value empty, which renders as a blank label rather than a visible mistake', () => {
    for (const [locale, catalogue] of [['en', en], ['nl', nl]] as const) {
      for (const path of paths(catalogue)) {
        const value = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], catalogue)
        expect(typeof value === 'string' && value.trim() !== '', `${locale}: ${path}`).toBe(true)
      }
    }
  })

  // CONTRIBUTING.md states this catalogue's size in prose, in two places, and it is the one fact about
  // the catalogue that lives in a file nothing here reads - everything above compares en.json and
  // nl.json against each other, never against a number typed by hand somewhere else. That number
  // has already gone stale twice on this branch, silently both times, because nothing checked it:
  // once when the branch that introduced it undercounted, and again when a later commit added two
  // keys and nobody updated the sentence two files away. Regexes anchored on the surrounding
  // words, not a bare \d+ - CONTRIBUTING.md has other numbers in it - and each match is asserted
  // non-null before its number is compared, so a reworded sentence fails loudly with a message
  // naming the sentence that moved, rather than the regex silently matching nothing and this test
  // vacuously passing the way the branch's earlier drift went uncaught.
  it('states its own key count correctly in both places CONTRIBUTING.md gives it', () => {
    const contributing = readFileSync(new URL('../../../CONTRIBUTING.md', import.meta.url), 'utf8')
    const total = paths(en).length

    const complete = contributing.match(/both complete at (\d+) keys/)
    expect(complete, 'CONTRIBUTING.md: "both complete at N keys" was not found - has that sentence been reworded?')
      .not.toBeNull()
    expect(Number(complete![1]), 'CONTRIBUTING.md: "both complete at N keys"').toBe(total)

    const translate = contributing.match(/translate its (\d+) keys/)
    expect(translate, 'CONTRIBUTING.md: "translate its N keys" was not found - has that sentence been reworded?')
      .not.toBeNull()
    expect(Number(translate![1]), 'CONTRIBUTING.md: "translate its N keys"').toBe(total)
  })
})
