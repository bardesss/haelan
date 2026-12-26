import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { androidColorFiles, androidDimenFile } from '../../packages/tokens/src/android.js'

// A checkout that generated its token resources before a file was added still has the older ones,
// and only this list in the Gradle build turns that into the command to run.
it('the Gradle build asks for every generated token file', () => {
  const gradle = readFileSync(new URL('../../apps/android/app/build.gradle.kts', import.meta.url), 'utf8')
  const required = /val tokensFiles = listOf\(([^)]*)\)/.exec(gradle)?.[1] ?? ''
  const named = [...required.matchAll(/"([^"]+)"/g)].map((m) => m[1])
  expect(named.sort()).toEqual([...androidColorFiles(), androidDimenFile()].map((f) => f.path).sort())
})
