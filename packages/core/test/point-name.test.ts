import { describe, expect, it } from 'vitest'
import { pointIdOf } from '../src/api/pointName.ts'

const nameOf = (id: string, user = 'me', type = 'weight') => `users/${user}/dataTypes/${type}/dataPoints/${id}`

describe('pointIdOf', () => {
  it('reads the last segment of a Google name of that type', () => {
    expect(pointIdOf(nameOf('abc'), 'weight')).toBe('abc')
    expect(pointIdOf(nameOf('a:b=', '123'), 'weight')).toBe('a:b=')
  })

  it('refuses anything that is not such a name', () => {
    expect(pointIdOf('3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b', 'nutrition-log')).toBeNull()
    expect(pointIdOf('nutrition-log:1:0', 'nutrition-log')).toBeNull()
    expect(pointIdOf(nameOf('abc', 'me', 'height'), 'weight')).toBeNull()
    expect(pointIdOf(`${nameOf('abc')}/extra`, 'weight')).toBeNull()
    expect(pointIdOf(`x/${nameOf('abc')}`, 'weight')).toBeNull()
  })

  it('refuses a segment that would change which address is asked', () => {
    for (const bad of ['', '.', '..', 'a b', 'a?b', 'a#b', 'a\nb']) {
      expect(pointIdOf(nameOf(bad), 'weight'), JSON.stringify(bad)).toBeNull()
      expect(pointIdOf(nameOf('abc', bad), 'weight'), JSON.stringify(bad)).toBeNull()
    }
    expect(pointIdOf(nameOf('a/b'), 'weight')).toBeNull()
  })
})
