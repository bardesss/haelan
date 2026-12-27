import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { basemapStyle, type MapColors } from '../../apps/web/src/pages/activity/basemap.ts'

// The app draws the streets under a route with the website's own style: its layers, widths, tiles and
// credit, with a name in the place of each colour and of the route. MapStyle.kt fills those in from
// the app's own resources. Changed the website's map? `pnpm test android-map-style -u` writes the
// app's file again, and the emulator's pictures show what became of it.
const APP = new URL('../../apps/android/app/src/main/', import.meta.url)
const FILE = new URL('res/raw/map_style.json', APP)

const COLORS: MapColors = {
  land: 'map_land', water: 'map_water', park: 'map_park', building: 'map_building', road: 'map_road',
  roadMajor: 'map_road_major', label: 'map_label', labelHalo: 'map_label_halo', route: 'accent',
}

const START = {
  atMs: 0, latitude: 0, longitude: 0,
  altitudeMetres: null, horizontalAccuracyMetres: null, verticalAccuracyMetres: null,
}

describe('the streets under a route in the app', () => {
  it('are drawn as on the website', async () => {
    const style = basemapStyle([], COLORS, [{ point: START }])
    await expect(`${JSON.stringify(style, null, 2)}\n`).toMatchFileSnapshot('../../apps/android/app/src/main/res/raw/map_style.json')
  })

  it('get a colour for every name', () => {
    const kotlin = readFileSync(new URL('java/com/haelan/android/workout/MapStyle.kt', APP), 'utf8')
    const named = [...kotlin.matchAll(/"(\w+)" to R\.color\.(\w+)/g)]
    for (const [, name, color] of named) expect(color).toBe(name)
    expect(named.map(([, name]) => name).sort()).toEqual(Object.values(COLORS).sort())
  })

  it('come from one host', () => {
    const file = readFileSync(FILE, 'utf8')
    const fetched = file.replace(/"attribution": ".*"/, '')
    expect([...new Set([...fetched.matchAll(/https?:\/\/([^/"]+)/g)].map(([, host]) => host))]).toEqual(['tiles.openfreemap.org'])
    const map = readFileSync(new URL('java/com/haelan/android/workout/StreetMap.kt', APP), 'utf8')
    expect(map).toContain('private const val HOST = "tiles.openfreemap.org"')
  })
})
