import { describe, expect, it } from 'vitest'
import { groupKeyOf, groupSources, NO_DECISIONS } from '../src/api/sourceGroups.ts'
import type { GroupableSource, GroupDecisions } from '../src/api/sourceGroups.ts'

// Synthetic sources only: the package names are the real ones the rule is keyed on, the codes, ids
// and dates are made up.
const HC = 'com.android.healthconnect.phone'

type Shape = [kind: GroupableSource['kind'], displayName: string]

const SAME: Record<string, Shape[]> = {
  watch: [
    ['device', 'Pixel Watch 4'], ['device', 'Google Pixel Watch 4'], ['device', 'google pixel watch 4 (45mm)'],
    ['device', 'Pixel Watch 4 (45.5 mm)'], ['device', 'Pixel Watch 4 (com.fitbit.FitbitMobile)'],
  ],
  phone: [
    ['device', 'Pixel 10 Pro'], ['device', `Pixel 10 Pro (${HC})`], ['device', `Pixel 10 Pro (${HC}.0a1b2c)`],
  ],
  'another phone': [['device', 'Pixel 11 Pro']],
  'an app': [['app', 'com.hevy'], ['device', 'Pixel 10 Pro (com.hevy)']],
  'an app nobody knows': [['app', 'com.example.steps'], ['device', 'Pixel 10 Pro (com.example.steps)']],
  'health connect': [['app', HC], ['app', `${HC}.0a1b2c`], ['app', `${HC}.9f8e7d`]],
  fitbit: [['app', 'FITBIT'], ['app', 'FITBIT_WEB_API'], ['app', 'com.fitbit.FitbitMobile']],
  openscale: [['app', 'health.openscale.sync.oss'], ['app', 'com.health.openscale.sync.oss']],
  'typed in on the phone': [['manual', 'Pixel 10 Pro'], ['manual', `Pixel 10 Pro (${HC}.0a1b2c)`]],
  'typed in in the app': [['manual', 'com.hevy'], ['manual', 'Pixel 10 Pro (com.hevy)']],
  'typed in in fitbit': [['manual', 'FITBIT'], ['manual', 'FITBIT_WEB_API']],
  'no name at all': [['app', 'unknown']],
}

const src = (id: string, displayName: string, over: Partial<GroupableSource> = {}): GroupableSource =>
  ({ id, displayName, kind: 'device', alias: null, firstSeenDate: '2026-09-04', ...over })
const none = NO_DECISIONS
const out = (...ids: string[]): GroupDecisions => ({ ...none, takenOut: new Set(ids) })

describe('groupKeyOf', () => {
  const keys = Object.entries(SAME).map(([what, shapes]) =>
    ({ what, keys: shapes.map(([kind, displayName]) => groupKeyOf({ kind, displayName })) }))

  it.each(keys)('is one key for $what', ({ keys: of }) => {
    expect(new Set(of).size).toBe(1)
  })

  it('is another key for every other device, app and way of entering', () => {
    expect(new Set(keys.map(({ keys: of }) => of[0])).size).toBe(keys.length)
  })
})

describe('groupSources', () => {
  it('stands at the place of its highest source, with its sources in order', () => {
    const groups = groupSources([
      src('phoneA', 'Pixel 10 Pro'), src('phoneB', `Pixel 10 Pro (${HC}.0a1b2c)`), src('watch', 'Pixel Watch 4'),
    ], ['phoneB', 'watch', 'phoneA'], none)
    expect(groups.map((g) => g.sourceIds)).toEqual([['phoneB', 'phoneA'], ['watch']])
  })

  it('puts sources missing from the order last, in the order they were given', () => {
    const groups = groupSources([
      src('c', 'Pixel 11 Pro'), src('b', 'Pixel 10 Pro'), src('a', 'Pixel Watch 4'),
    ], ['a'], none)
    expect(groups.map((g) => g.sourceIds)).toEqual([['a'], ['c'], ['b']])
  })

  it('shows the name of the highest source that has one', () => {
    const [group] = groupSources([
      src('a', 'Pixel Watch 4'), src('b', 'Google Pixel Watch 4', { alias: 'My watch' }),
      src('c', 'Pixel Watch 4 (45mm)', { alias: 'Old name' }),
    ], ['a', 'b', 'c'], none)
    expect(group).toMatchObject({ name: 'My watch', alias: 'My watch' })
  })

  it('calls a group of several after the device, without Google and the size', () => {
    const [group] = groupSources([
      src('a', 'Google Pixel Watch 4 (45mm)'), src('b', 'Pixel Watch 4'),
    ], ['a', 'b'], none)
    expect(group).toMatchObject({ name: 'Pixel Watch 4', alias: null, defaultName: null })
  })

  it('keeps the name of a device that stands alone, without the package behind it', () => {
    expect(groupSources([src('a', 'Google Pixel Watch 4 (45mm)')], [], none)[0]!.name).toBe('Google Pixel Watch 4 (45mm)')
    expect(groupSources([src('a', `Pixel 10 Pro (${HC}.0a1b2c)`)], [], none)[0]!.name).toBe('Pixel 10 Pro')
  })

  it('gives a known app its key, and Fitbit its plain name', () => {
    const [hevy, fitbit] = groupSources([
      src('h', 'Pixel 10 Pro (com.hevy)'), src('f', 'FITBIT_WEB_API', { kind: 'app' }),
    ], ['h', 'f'], none)
    expect(hevy).toMatchObject({ name: 'Hevy', defaultName: { key: 'hevy', since: null, tag: null } })
    expect(fitbit).toMatchObject({ name: 'Fitbit', defaultName: null })
  })

  it('says a source without a name is itself by its id', () => {
    expect(groupSources([src('a1', '')], [], none)[0]!.name).toBe('a1')
  })

  it('keeps two sources without a name apart', () => {
    expect(groupSources([src('a1', ''), src('b1', '')], [], none)).toHaveLength(2)
  })

  it('tells the typed in group from the measured one', () => {
    const [measured, typed] = groupSources([
      src('m', 'Pixel 10 Pro'), src('t', 'Pixel 10 Pro', { kind: 'manual' }),
    ], ['m', 't'], none)
    expect(measured!.defaultName).toBeNull()
    expect(typed!.defaultName).toMatchObject({ byHand: true })
    expect(typed!.name).toBe('Pixel 10 Pro, entered by hand')
  })

  it('gives a source taken out a row of its own that knows where it came from', () => {
    const groups = groupSources([
      src('a', 'Pixel Watch 4', { alias: 'My watch' }), src('b', 'Google Pixel Watch 4'), src('c', 'Pixel Watch 4 (45mm)'),
    ], ['a', 'b', 'c'], out('b'))
    expect(groups.map((g) => g.sourceIds)).toEqual([['a', 'c'], ['b']])
    expect(groups[0]!.returnsTo).toBeNull()
    expect(groups[1]).toMatchObject({ name: 'Google Pixel Watch 4', returnsTo: { name: 'My watch', alias: 'My watch' } })
    expect(groups[0]!.key).not.toBe(groups[1]!.key)
  })

  it('offers no way back when the rest of its group is taken out too', () => {
    const groups = groupSources([src('a', 'Pixel Watch 4'), src('b', 'Google Pixel Watch 4')], [], out('a', 'b'))
    expect(groups.map((g) => g.returnsTo)).toEqual([null, null])
  })

  it('has every source in exactly one group', () => {
    const all = Object.values(SAME).flat().map(([kind, displayName], at) => src(`s${at}`, displayName, { kind }))
    const ids = groupSources(all, [], none).flatMap((g) => g.sourceIds)
    expect([...ids].sort()).toEqual(all.map((s) => s.id).sort())
  })
})

describe('groupSources with what a person decided', () => {
  const watch = src('w1', 'Pixel Watch 4'), copy = src('w2', 'Google Pixel Watch 4'), other = src('o', 'Clock of mine')
  const key = (source: GroupableSource) => groupKeyOf(source)
  const joined = (...pairs: [from: GroupableSource, into: GroupableSource][]): GroupDecisions =>
    ({ ...none, joins: new Map(pairs.map(([from, into]) => [key(from), key(into)])) })

  it('calls a group by the name given to it, over the name of any source', () => {
    const [group] = groupSources([{ ...watch, alias: 'Old name' }, copy], ['w1', 'w2'],
      { ...none, names: new Map([[key(watch), 'My watch']]) })
    expect(group).toMatchObject({ name: 'My watch', alias: 'My watch' })
  })

  it('is one row for two groups joined by hand, with the name of the one they were joined into', () => {
    const groups = groupSources([watch, copy, { ...other, alias: 'Clock' }], ['w1', 'o', 'w2'], joined([other, watch]))
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ key: key(watch), name: 'Pixel Watch 4', alias: null, sourceIds: ['w1', 'o', 'w2'], ownIds: ['w1', 'w2'] })
    expect(groups[0]!.joined).toEqual([expect.objectContaining({ name: 'Clock', alias: 'Clock', sourceIds: ['o'] })])
  })

  it('keeps the joined ones together when the device they were joined into has no source left', () => {
    const third = src('t', 'Third')
    const groups = groupSources([other, third], ['t', 'o'], joined([other, watch], [third, watch]))
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ name: 'Third', ownIds: ['t'], sourceIds: ['t', 'o'] })
  })

  it('offers a source that was taken out the way back to the row its group is in now', () => {
    const groups = groupSources([watch, copy, other], ['o', 'w1', 'w2'], { ...joined([watch, other]), takenOut: new Set(['w2']) })
    expect(groups.map((g) => g.sourceIds)).toEqual([['o', 'w1'], ['w2']])
    expect(groups[1]!.returnsTo).toMatchObject({ name: 'Clock of mine' })
  })

  it('lets a source that was taken out be joined into another row', () => {
    const groups = groupSources([watch, copy, other], ['w1', 'o', 'w2'],
      { ...none, takenOut: new Set(['w2']), joins: new Map([['source:w2', key(other)]]) })
    expect(groups.map((g) => g.sourceIds)).toEqual([['w1'], ['o', 'w2']])
    expect(groups[1]!.returnsTo).toBeNull()
  })
})
