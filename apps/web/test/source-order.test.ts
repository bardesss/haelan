import { describe, expect, it } from 'vitest'
import { arrange, orderAfterMove } from '../src/pages/settings/sourceOrder.js'

const group = (...sourceIds: string[]) => ({ sourceIds })

describe('arrange', () => {
  it('shows a group at its highest source, with its sources in order', () => {
    expect(arrange([group('a1', 'a2'), group('b1')], ['a2', 'b1', 'a1']).placed).toEqual([group('a2', 'a1'), group('b1')])
    expect(arrange([group('a1', 'a2'), group('b1')], ['b1', 'a2', 'a1']).placed).toEqual([group('b1'), group('a2', 'a1')])
  })

  it('puts a source the order does not name last in its group, and a group it does not know apart', () => {
    const { placed, unplaced } = arrange([group('new', 'a1'), group('c1')], ['a1'])
    expect(placed).toEqual([group('a1', 'new')])
    expect(unplaced).toEqual([group('c1')])
  })

  it('knows when a group is spread out, and when it is not', () => {
    const groups = [group('a1', 'a2'), group('b1'), group('c1')]
    expect(arrange(groups, ['a1', 'b1', 'a2', 'c1']).spread).toBe(true)
    expect(arrange(groups, ['a1', 'a2', 'b1', 'c1']).spread).toBe(false)
    expect(arrange(groups, []).spread).toBe(false)
  })
})

describe('orderAfterMove', () => {
  it('has every source exactly once, each group together', () => {
    const order = ['a1', 'b1', 'a2', 'c1']
    const { placed } = arrange([group('a1', 'a2'), group('b1'), group('c1')], order)
    expect(orderAfterMove(placed, order, 1, -1)).toEqual(['b1', 'a1', 'a2', 'c1'])
    expect(orderAfterMove(placed, order, 1, 1)).toEqual(['a1', 'a2', 'c1', 'b1'])
  })

  // One that arrived between the read of the groups and the read of the order.
  it('keeps a source the groups do not know yet, right after the one it follows', () => {
    const order = ['a1', 'x', 'b1']
    const { placed } = arrange([group('a1'), group('b1')], order)
    expect(orderAfterMove(placed, order, 1, -1)).toEqual(['b1', 'a1', 'x'])
    expect(orderAfterMove(placed, order, 0, 1)).toEqual(['b1', 'a1', 'x'])
    expect(orderAfterMove(arrange([group('a1'), group('b1')], ['x', 'a1', 'b1']).placed, ['x', 'a1', 'b1'], 1, -1)).toEqual(['x', 'b1', 'a1'])
    expect(orderAfterMove(arrange([group('a1'), group('b1'), group('c1')], ['a1', 'x', 'b1', 'c1']).placed, ['a1', 'x', 'b1', 'c1'], 2, -1)).toEqual(['a1', 'x', 'c1', 'b1'])
  })
})
