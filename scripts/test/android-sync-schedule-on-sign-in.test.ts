import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// The background sync used to be scheduled only from the sync screen, so a person who signed in
// and never opened it was never synced. The app opens in one of two ways: through StartModel after a
// sign-in, or straight into AppActivity with a saved session. Same idiom as android-session-name-placement.test.ts:
// read the real Kotlin source, and fail loudly when the function is not found.
const root = new URL('../../', import.meta.url)
const LOGIN_PATH = 'apps/android/app/src/main/java/com/haelan/android/start/StartModel.kt'
const APP_PATH = 'apps/android/app/src/main/java/com/haelan/android/app/AppActivity.kt'

const DECLARATION = '\n    (?:private |internal |public |override )?(?:suspend )?fun '

function functionBody(path: string, functionName: string): string {
  const source = readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
  const declared = new RegExp(`${DECLARATION}${functionName}\\(`).exec(source)
  expect(declared, `${path}: '${functionName}' not found - has it moved or been renamed?`).not.toBeNull()
  const start = declared!.index
  const after = new RegExp(DECLARATION, 'g')
  after.lastIndex = start + 1
  const nextFun = after.exec(source)?.index ?? -1
  expect(nextFun, `${path}: could not find the end of '${functionName}'`).toBeGreaterThan(-1)
  return source.slice(start, nextFun)
}

describe('opening the app', () => {
  it('signedIn enqueues the background sync, so a sign-in that never opens the sync screen still syncs', () => {
    expect(functionBody(LOGIN_PATH, 'signedIn')).toMatch(/SyncSchedule\.enqueue\(app\)/)
  })

  it('AppActivity enqueues it as well, for a start that finds a saved session', () => {
    expect(functionBody(APP_PATH, 'onCreate')).toMatch(/SyncSchedule\.enqueue\(this\)/)
  })
})
