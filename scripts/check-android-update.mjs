// Installs an older release of the Android app on a running emulator, signs in as somebody would,
// updates to a newer APK and checks that the sign-in, the planned background sync and the stored
// day are still there. Then it signs in once more, in the newer app on an empty phone.
//
// The emulator tests cannot show this: they need the app to keep what they call, so they run on a
// build with more in it than a release has. This one only touches the screen, so the newer APK can
// be the release itself. Both APKs must carry the same key.
//
// Usage: node scripts/check-android-update.mjs <old.apk> <new.apk> [--stored-day]
//   --stored-day  the older app's day must be on screen without a connection. Not for versions up to
//                 0.12, whose day is not carried over.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { becomeRoot } from './adb-root.mjs'

const APP = 'com.haelan.android'
const PORT = 4235
// What the made-up day below shows for its night.
const NIGHT = '7h 00m'
const COOKIE = 'haelan_session=cookie-1'

const [oldApk, newApk, ...flags] = process.argv.slice(2)
if (!oldApk || !newApk) {
  console.error('usage: node scripts/check-android-update.mjs <old.apk> <new.apk> [--stored-day]')
  process.exit(1)
}

// No call takes minutes, and one that hangs would keep the job until its own limit.
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const shell = (command) => adb('shell', command)

const day = readFileSync(new URL('../apps/android/app/src/test/resources/glance/today.json', import.meta.url), 'utf8')

/** The paths somebody signed in asked for. */
let asked = []
const server = createServer((request, response) => {
  request.resume()
  const path = request.url ?? ''
  if (request.headers.cookie?.includes(COOKIE)) asked.push(path)
  const answer = (body, headers = {}) => response.writeHead(200, { 'content-type': 'application/json', ...headers }).end(body)
  if (path === '/api/auth/login') answer('{"personId":"p1"}', { 'set-cookie': `${COOKIE}; Path=/; HttpOnly` })
  else if (path === '/api/auth/me') answer('{"username":"robin","usesPhone":false}')
  else if (/^\/api\/v1\/p\/p1\/glance(\?|$)/.test(path)) answer(day)
  else response.writeHead(503).end()
})

async function until(what, read, seconds = 60) {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    const found = await read()
    if (found) return found
    await sleep(1000)
  }
  throw new Error(`${what}: not after ${seconds} seconds`)
}

/** Every part of the screen that says something or can be typed in. */
function screen() {
  let xml
  try {
    xml = adb('exec-out', 'uiautomator dump /dev/tty')
  } catch {
    return []
  }
  return [...xml.matchAll(/<node ([^>]*)>/g)].map(([, node]) => {
    const value = (name) => new RegExp(` ${name}="([^"]*)"`).exec(` ${node}`)?.[1] ?? ''
    const [left, top, right, bottom] = (value('bounds').match(/\d+/g) ?? []).map(Number)
    return {
      // A figure keeps its parts together on a line, which reads the same as a space.
      said: `${value('text')} ${value('content-desc')}`.replace(/&#160;|\u00a0/g, ' ').trim(),
      field: value('class') === 'android.widget.EditText',
      focused: value('focused') === 'true',
      x: Math.round((left + right) / 2),
      y: Math.round((top + bottom) / 2),
    }
  })
}
const tap = ({ x, y }) => shell(`input tap ${x} ${y}`)
const open = () => shell(`am start -W -n ${APP}/.LoginActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`)
const night = () => screen().find((part) => part.said.includes(NIGHT))
const log = () => adb('logcat', '-d')

/**
 * Fills in the sign-in screen, one field after the other. On a slow emulator a tap or a letter can
 * still be on its way when `input` returns, and then the next text lands in the field before it. So
 * this types only once the field has the focus, and goes on only once its whole text is there.
 */
async function signIn() {
  const field = (place) => {
    const fields = screen().filter((part) => part.field)
    return fields.length === 3 ? fields[place] : undefined
  }
  const texts = [
    ['address', `http://127.0.0.1:${PORT}`],
    ['username', 'robin'],
    // Shown as dots or as it is, depending on the version, so only its length is compared.
    ['password', 'made-up', (said) => said.length === 'made-up'.length],
  ]
  for (const [place, [name, text, arrived = (said) => said === text]] of texts.entries()) {
    tap(await until(`the ${name} field of the sign-in screen`, () => field(place)))
    await until(`the focus in the ${name} field`, () => field(place)?.focused)
    shell(`input text '${text}'`)
    await until(`the ${name} in its own field`, () => arrived(field(place)?.said ?? ''))
  }
  tap(await until('the sign-in button', () => screen().findLast((part) => part.said === 'Sign in')))
}

const plannedSync = () => new RegExp(`JOB #\\S+?/(\\d+): \\S+ ${APP}/androidx\\.work\\.`).exec(shell('dumpsys jobscheduler'))?.[1]

async function check() {
  await becomeRoot(adb)
  // The emulator has a keyboard of its own, so none covers the screen.
  shell('settings put secure show_ime_with_hard_keyboard 0')
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`)

  adb('install', oldApk)
  open()
  await signIn()
  await until('the day in the older app', night)
  await until('the background sync the older app plans', plannedSync)
  shell('input keyevent HOME')
  // Long enough for what it stores after the day is on screen.
  await sleep(5000)

  adb('logcat', '-c')
  adb('install', '-r', newApk)
  console.log(`updated to ${/versionName=\S+/.exec(shell(`dumpsys package ${APP}`))?.[0]}`)

  // The app is not opened first: that plans the sync anew, under whatever name it has now. The clock
  // goes a day on, because WorkManager runs nothing before its time.
  const planned = await until('the sync the older app planned, after the update', plannedSync)
  shell('settings put global auto_time 0')
  shell(`date @${Math.floor(Date.now() / 1000) + 24 * 3600}`)
  const ran = await until('the background sync', () => {
    try {
      shell(`cmd jobscheduler run -f ${APP} ${planned}`)
    } catch {
      // It has started by itself and has another number for its next turn.
    }
    return /Worker result (\w+) for Work \[.*com\.haelan\.android\.SyncWorker/.exec(log())?.[1]
  })
  // The emulator has no Health Connect, which is only asked for with a session: signed out is SUCCESS.
  if (ran !== 'RETRY') throw new Error(`the background sync ended with ${ran}, as it does without a sign-in`)
  console.log('the sync the older app planned runs, and is signed in')

  if (flags.includes('--stored-day')) {
    adb('reverse', '--remove', `tcp:${PORT}`)
    open()
    await until('the stored day without a connection', night)
    console.log('the stored day is there without a connection')
    shell(`am force-stop ${APP}`)
    adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`)
  }

  asked = []
  open()
  await until('the day in the newer app', night)
  await until('a question with the session of the older app', () => asked.some((path) => path.includes('/glance')))
  console.log('the newer app is signed in')

  adb('uninstall', APP)
  adb('install', newApk)
  open()
  await signIn()
  await until('the day after signing in to the newer app', night)
  console.log('signing in to the newer app works')
  if (new RegExp(`AndroidRuntime: Process: ${APP},`).test(log())) throw new Error('the newer app crashed')
}

await new Promise((done) => server.listen(PORT, '127.0.0.1', done))
try {
  await check()
} catch (error) {
  console.error(`::error::${error instanceof Error ? error.message : error}`)
  console.error(`on screen: ${JSON.stringify(screen().map((part) => part.said).filter(Boolean))}`)
  console.error(`asked for: ${JSON.stringify(asked)}`)
  console.error(log().split('\n').filter((line) => /WM-|AndroidRuntime|haelan/i.test(line)).slice(-150).join('\n'))
  process.exitCode = 1
} finally {
  server.close()
  server.closeAllConnections()
}
