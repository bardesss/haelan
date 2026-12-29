// Seeds a fresh data directory with a year of plausible demo data, so an instance can be booted
// against it and looked at - either by a household kicking the tyres or by the next unit taking
// README screenshots. A rebuild follows the seed in the same run, because a directory holding
// only `raw_payloads` boots to an empty dashboard until something derives from it, and there is
// no reason to make whoever runs this wait for the next boot to find that out.
//
// It also leaves the wizard already finished, bound to the person it just seeded. The setup
// wizard mints its own person on first boot and asks for a real Google OAuth client; left to that,
// the household member who signs in owns none of the data this script just wrote, and getting from
// a seeded directory to a browsable dashboard means either running the whole wizard against a fake
// client (which cannot finish, since consent is a real redirect to Google) or reaching into the
// stores by hand. Three implementers have now done the latter, each writing their own throwaway
// script for it. completeSetup in apps/server/test/harness.ts already does this shape honestly for
// tests - PeopleStore.create, AccountStore.create, SettingsStore.put, markSetupComplete - and the
// block below follows it, so a fourth bypass never gets invented.
//
// A script rather than a test, deliberately: the same reason check-enum-drift.mjs gives for
// itself, adapted - this writes real files to a real directory, which is not what a test suite's
// temp-and-delete discipline is for. It answers "give me something to look at", not a question
// about the code.
//
// Usage: node --experimental-strip-types scripts/seed-demo.mjs <dir> [days]

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const { DATABASE_FILENAME } = await import('../packages/core/src/db/open.ts')

const [, , dirArg, daysArg] = process.argv
if (!dirArg) {
  console.error('usage: node --experimental-strip-types scripts/seed-demo.mjs <dir> [days]')
  process.exit(1)
}

const days = daysArg === undefined ? 365 : Number(daysArg)
if (!Number.isInteger(days) || days <= 0) {
  console.error(`days must be a positive whole number, got ${daysArg}`)
  process.exit(1)
}

const dir = resolve(dirArg)

// The one rule this script cannot break. There is no undo for a demo seed written over a real
// instance, and the intraday history it would overwrite cannot be re-fetched: the API only keeps
// a recent window of it. Checked before anything in this directory is touched at all - before
// openHaelan, which would otherwise open the very file this guards against overwriting.
const dbPath = join(dir, DATABASE_FILENAME)
if (existsSync(dbPath)) {
  console.error(`refusing to seed ${dir}: ${dbPath} already exists. Point this at an empty directory.`)
  process.exit(1)
}

const { openHaelan } = await import('../packages/core/src/instance.ts')
const { seedPerson } = await import('../packages/core/src/testing/fixtures.ts')
const { seedArchive, localMidnightMs } = await import('../packages/core/src/testing/seed.ts')
const { runRebuild } = await import('../packages/core/src/rebuild/runRebuild.ts')
const { PeopleStore } = await import('../packages/core/src/store/people.ts')
const { AccountStore } = await import('../packages/core/src/store/accounts.ts')
const { SyncStateStore } = await import('../packages/core/src/store/syncState.ts')
const { SCOPES } = await import('../packages/core/src/api/oauth.ts')
const { quickLogInstant } = await import('../packages/core/src/query/quickLog.ts')
const { PersonQuery } = await import('../packages/core/src/query/personQuery.ts')
const { oneNightPerDate } = await import('../packages/core/src/api/nights.ts')
const { ConnectorWorkouts } = await import('../packages/core/src/store/connectorWorkouts.ts')
const { SourceRegistry } = await import('../packages/core/src/store/sources.ts')
const { dataTypeById } = await import('../packages/core/src/api/catalogue.ts')
const { body, samplePoint } = await import('../packages/core/src/testing/payloads.ts')
const { parseWorkouts } = await import('../apps/server/src/connect/workoutSchema.ts')
const { shiftLocalDate } = await import('../packages/core/src/derive/localDay.ts')
const { zoneOffsetMinutes } = await import('../packages/core/src/sync/localDate.ts')
// The instant the demo's browser, recorder and capture server are all pinned to (instant.ts says
// why it is midday on the last seeded day). A self-contained module with no imports of its own,
// so reaching into apps/web from here pulls in nothing else.
const { DEMO_CLOCK_MS, DEMO_INSTANT_MS } = await import('../apps/web/src/demo/instant.ts')

const PERSON_ID = 'demo'
const USERNAME = 'demo'
// A known password, printed below and said again wherever the README points at this script.
// Correct for a directory this script itself refuses to write over an existing database (see the
// refusal above) - wrong for anything this script did not just create.
//
// Eight characters because accounts.create refuses fewer (accounts.ts), and it is the same word
// twice rather than something stronger because a memorable one is the point here: this account is
// published in the README and exists only in a directory the seeder just made.
const PASSWORD = 'demodemo'

// Anchored, not "today". Spec section 3 requires a screenshot regenerated next month to show the
// same chart, and the fixed PRNG below only guarantees that if the calendar window it draws over
// is fixed too - weekday alignment (isSunday in seed.ts) moves against a fixed draw sequence
// whenever the end date moves, so "always looks current" and "reproducible" cannot both hold.
// This is the ruling: reproducible wins, since it is what the spec actually asked for.
const DEMO_END_DATE = '2026-09-07'
// Local midnight, not UTC midnight: seedArchive generates in UTC-day chunks, and a UTC-midnight
// endMs lets the last chunk straddle Amsterdam's own day boundary, spilling an hour or two past it
// into a new local day that nothing after endMs ever fills back in - the demo's most recent bar,
// reading nearly empty on Activity and the Dashboard, which is exactly the right-hand edge a
// stranger's eye lands on first. localMidnightMs closes the span on a completed local day instead,
// so there is nothing left on the far side of it to spill into. See its own comment in seed.ts.
const endMs = localMidnightMs(DEMO_END_DATE)
// Two copies of DEMO_END_DATE (instant.ts says why), so a drift between them fails here, loudly,
// rather than cutting the wrong day at the clock below.
if (endMs !== DEMO_INSTANT_MS) {
  console.error(`seed-demo's end (${endMs}) and instant.ts's DEMO_INSTANT_MS (${DEMO_INSTANT_MS}) disagree`)
  process.exit(1)
}

const instance = openHaelan(dir)
try {
  const nowMs = Date.now()

  // seedPerson, not PeopleStore.create: it leaves the built-version stamps unset, which is what
  // marks this person as needing the rebuild below. A person stamped at the current versions
  // from birth would have nothing for runRebuild to pick up.
  seedPerson(instance.db, PERSON_ID, { displayName: 'Demo' })
  // A birth date and a sex, which the body age page needs to say anything: without them it answers
  // "add your birth date" and the published demo would show that card instead of a figure. Through
  // the store setters, like every other profile write, rather than a seedPerson option the fixture
  // does not have. The seed's weekly daily VO2 max (seedArchive's dailyVo2Max) is the third input.
  const seededPeople = new PeopleStore(instance.db)
  seededPeople.setBirthDate(PERSON_ID, '1984-04-12')
  seededPeople.setSex(PERSON_ID, 'male')

  // demoRoute: true is what makes this call different from every other caller of seedArchive,
  // including packages/core/test/seed.test.ts's own "seeds no workout route". Task 7 proved a
  // real GPS trace cannot reach the demo through the ordinary capture path; this is the other
  // half of that finding - the demo should still show the route feature, on a route obviously
  // fabricated for the purpose (seed.ts's syntheticRoute: a perfect circle over open ocean,
  // nowhere near this household), rather than shipping a capability nobody can see without
  // installing the app and going for a run.
  // lastDayUntilMs: the last day stops at the demo's own clock, the way a real archive's today
  // stops at its last sync. Without it the seed wrote that day whole, and the Dashboard, captured
  // at midday, said "Good afternoon" over "today until 23:00". See seedArchive's own comment.
  // phoneWorkout: one walk the phone alone recorded, the day before the demo day, with no Google
  // copy. Its page shows the figures filled from the phone's samples and, since this person is
  // connected to Google below, the note that Google's own figures are still coming. Five payloads
  // more than before, and no other payload changed (seed.test.ts proves both).
  // spotReadings: blood glucose twice a week and a body temperature now and then, which the Health
  // page lists under "Also measured".
  // rhythmEvents: two ECGs and an irregular rhythm alert in the last week, for that page's list of them.
  // irregularWeight: weigh-ins the way a household makes them, and body fat, for the Weight page. Most
  // also have lean mass, body water and bone mass, which arrive as uploads from the phone app.
  // foodLog: foods by meal and glasses drunk on most days, for the Nutrition page.
  const seeded = seedArchive({
    archive: instance.archive, personId: PERSON_ID, days, endMs, demoRoute: true, lastDayUntilMs: DEMO_CLOCK_MS,
    phoneWorkout: true, dailyVo2Max: true, spotReadings: true, rhythmEvents: true,
    irregularWeight: true, foodLog: true,
  })

  // Before the rebuild, so the figures of its day are worked out with everything else.
  // Its day is the third from the end, so a shorter span has no such day.
  if (days >= 3) seedStrengthWorkout()

  const report = runRebuild({
    db: instance.db,
    archive: instance.archive,
    peopleStore: new PeopleStore(instance.db),
    priority: instance.sourcePriority,
    overrides: instance.overrides,
    settings: instance.settings,
    nowMs,
  })

  if (report.failures.length > 0) {
    for (const failure of report.failures) console.error(`rebuild failed for ${failure.personId}:`, failure.error)
    process.exit(1)
  }

  // Quick logging (M9c), on for the demo person, and 8 weeks of what its panel would have
  // written, so the capture sees the chips, moods, events and note a real instance would.
  // Through the stores and quickLogInstant, after the rebuild so the nights it reads exist.
  seedQuickLog()

  const built = report.people[0]
  console.log(`wrote ${seeded.payloads} payloads, ${days} days, person '${PERSON_ID}', into ${dir}`)
  if (built) {
    console.log(`rebuilt: ${built.samples} samples, ${built.dailyRows} daily rows, `
      + `${built.sessions} sessions, ${built.observations} observations`)
  } else {
    // Would mean the fresh person seedPerson just inserted was not seen as needing a rebuild -
    // a real gap in this script's own premise, not a quiet success.
    console.error('runRebuild did not rebuild the person this script just seeded')
    process.exit(1)
  }

  // What a finished wizard would have left behind, bound to PERSON_ID rather than to a person of
  // the wizard's own minting. Same shape as completeSetup in apps/server/test/harness.ts, for the
  // same reason: PeopleStore.create there (not called here - seedPerson above already made the
  // person row) stamps current versions, AccountStore.create makes someone who can sign in and own
  // it, SettingsStore.put and markSetupComplete are what setupStep in settings.ts reads to decide
  // the wizard is done.
  await new AccountStore(instance.db).create({
    id: `${PERSON_ID}-account`, personId: PERSON_ID, username: USERNAME, password: PASSWORD,
    isAdmin: true, nowMs,
  })
  // The operator's own port, not this script's guess at it. A baseUrl naming a port the server is
  // not listening on is the redirect-URI mismatch the wizard exists to warn about, arriving by way
  // of the demo instead.
  const port = process.env.HAELAN_PORT ?? '4235'
  instance.settings.put({ baseUrl: `http://localhost:${port}`, consentPath: 'localhost', nowMs })
  // A client nobody at Google issued. setupStep only checks that a client is on file, not that
  // Google accepts it (see its own comment in settings.ts), and this script's whole point is an
  // instance nobody needs a Google Cloud project to look at.
  instance.credentials.putClient({
    clientId: 'demo.apps.googleusercontent.com', clientSecret: 'not-a-real-secret', nowMs,
  })
  // A refresh token this instance can decrypt but Google never issued, so the dashboard opens
  // straight onto the data below rather than on ConnectGoogle.tsx's "connect your Google account"
  // card - which would otherwise sit above every one of this data's own screenshots, and reads as
  // exactly the kind of broken a stranger's eye catches first. The sync runner still tries this
  // token against the real token endpoint once on boot and fails there, the same failure a revoked
  // grant produces; nothing it wrote is at risk from that, since a sync only ever reads from
  // Google, never rewrites what seedArchive already put on disk.
  instance.credentials.putRefreshToken({
    personId: PERSON_ID, refreshToken: 'seed-demo-does-not-talk-to-google', scopes: [...SCOPES], nowMs,
  })
  // And a sync an hour before the demo clock, the last hour the seed holds. Without one the settings
  // say "Nothing from Google yet" beside a year of days that came from it.
  const sync = new SyncStateStore(instance.db)
  const syncedAtMs = DEMO_CLOCK_MS - 3_600_000
  for (const { dataType } of sync.dueJobs([PERSON_ID], syncedAtMs)) {
    sync.recordSuccess({ personId: PERSON_ID, dataType, highWaterMs: syncedAtMs, nowMs: syncedAtMs })
  }
  instance.settings.markSetupComplete(nowMs)

  console.log(`setup complete: sign in at http://localhost:${port} with username '${USERNAME}' and `
    + `password '${PASSWORD}' - a known password, correct for this throwaway directory and wrong `
    + 'for any other.')
} finally {
  instance.close()
}

/**
 * 8 weeks of logging, ending on the demo day: long enough for the Logbook to set its last 4 weeks
 * beside the 4 before them. The demo's dashboard steps back through fewer (DAY_WINDOW in
 * demo/capture/record.tsx). A fixed pattern, not a draw, so the capture and its screenshots repeat:
 *
 * - a mood on every day but Saturdays (the day nobody opened the app): 4 most days, 2 on the
 *   Sundays after a Saturday's alcohol, 3 on the two days of an illness;
 * - caffeine at 08:10 every day and again at 14:30 on weekdays, tapped as it was drunk;
 * - alcohol on five Saturdays, tapped the morning after, so it lands where the production rule
 *   puts a past day's tap (an hour before that night's bedtime, or 21:00 with no night);
 * - illness on two consecutive weekdays, tapped each morning;
 * - medication on those days, the day after and once before, with its value and a note of its own;
 * - a sauna on four Sundays, and a trip of three days, with its end and a note;
 * - six notes, one of them on the Saturday of the late dinner;
 * - nothing at all on two days, which leaves a gap to see.
 *
 * The demo day's own taps stop before the demo clock (midday), as a real day's stop at now.
 */
function seedQuickLog() {
  new PeopleStore(instance.db).setQuickLogEnabled(PERSON_ID, true)
  const timeZone = 'Europe/Amsterdam'
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(DEMO_CLOCK_MS)
  const ago = (days) => shiftLocalDate(today, -days)
  const firstDay = ago(55)
  const alcoholDays = new Set([8, 15, 29, 43, 50].map(ago))
  const illnessDays = new Set([24, 25].map(ago))
  const medicationDays = new Set([23, 24, 25, 40].map(ago))
  const saunaDays = new Set([7, 14, 21, 42].map(ago))
  const emptyDays = new Set([11, 20].map(ago))
  const tripDay = ago(19)
  const notes = [
    [1, 'Slept in, long walk after.'], [6, 'First run without knee pain since July.'], [15, 'Late dinner with friends.'],
    [17, 'Late train, short night.'], [25, 'Headache since the afternoon.'], [42, 'Tried the new sauna in town.'],
  ]
  const nights = new PersonQuery(instance.db, PERSON_ID)

  // A tap made live at `hhmm` on `day`: quickLogInstant's today branch, with that moment as now.
  const liveAt = (day, hhmm) => {
    const [h, m] = hhmm.split(':').map(Number)
    const naive = Date.parse(`${day}T00:00:00Z`) + (h * 60 + m) * 60_000
    // The offset read twice, as core's wallClockMs does, so a clock change day still reads the wall.
    const nowMs = naive - zoneOffsetMinutes(naive - zoneOffsetMinutes(naive, timeZone) * 60_000, timeZone) * 60_000
    return quickLogInstant({ day, today: day, nowMs, timeZone, nightStartMs: null })
  }
  // A tap made the morning after, for `day`: the route's own lookup of the night that followed it.
  const dayAfterFor = (day) => {
    const following = shiftLocalDate(day, 1)
    const night = oneNightPerDate(nights.sleepNights({ from: following, to: following }))[0] ?? null
    return quickLogInstant({ day, today: following, nowMs: DEMO_CLOCK_MS, timeZone, nightStartMs: night?.startMs ?? null })
  }
  let events = 0
  const tap = (kind, at) => {
    instance.events.add({ personId: PERSON_ID, kind, ...at })
    events += 1
  }

  let moods = 0
  for (let day = firstDay; day <= today; day = shiftLocalDate(day, 1)) {
    if (emptyDays.has(day)) continue
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
    const saturday = weekday === 6
    const afterAlcohol = alcoholDays.has(shiftLocalDate(day, -1))
    if (!saturday) {
      const score = illnessDays.has(day) ? 3 : afterAlcohol ? 2 : 4
      instance.moods.put({ personId: PERSON_ID, localDate: day, score, nowMs: DEMO_CLOCK_MS })
      moods += 1
    }
    const times = weekday === 0 || saturday ? ['08:10'] : ['08:10', '14:30']
    for (const hhmm of times) {
      const at = liveAt(day, hhmm)
      if (at.startedAtMs >= DEMO_CLOCK_MS) continue
      tap('caffeine', at)
    }
    if (illnessDays.has(day)) tap('illness', liveAt(day, '09:00'))
    if (medicationDays.has(day)) tap('medication', { ...liveAt(day, '09:30'), value: 400, note: 'against the headache' })
    if (saunaDays.has(day)) tap('sauna', liveAt(day, '17:20'))
    if (alcoholDays.has(day)) tap('alcohol', dayAfterFor(day))
    if (day === tripDay) {
      const end = liveAt(shiftLocalDate(day, 2), '18:00')
      tap('travel', {
        ...liveAt(day, '09:00'), endedAtMs: end.startedAtMs, endedAtOffsetMinutes: end.startedAtOffsetMinutes, note: 'work trip to Berlin',
      })
    }
  }
  for (const [days, body] of notes) instance.notes.put({ personId: PERSON_ID, localDate: ago(days), body, nowMs: DEMO_CLOCK_MS })
  console.log(`quick logging on: ${moods} moods, ${events} events and ${notes.length} notes from ${firstDay} to ${today}`)
}

/**
 * One evening of strength training two days before the demo day, recorded twice: by the watch, with
 * heart rate and calories, and by a connected app, with the exercises and sets. The two overlap, so
 * the app shows them as one workout.
 *
 * Every figure is fixed, not drawn, so the rest of the archive stays what it was. The minutes stay
 * clear of the hour, where the seed's daily heart rate curve has its reading.
 */
function seedStrengthWorkout() {
  const minute = 60_000
  const date = '2026-09-04'
  const at = (hhmm) => Date.parse(`${date}T${hhmm}:00+02:00`)

  const watch = { startMs: at('18:04'), endMs: at('18:51') }
  const archive = (dataType, endMs, points) => instance.archive.put({
    personId: PERSON_ID, dataType, requestParams: { filter: `strength workout ${date}`, pageSize: 10_000, pageToken: null },
    fetchEpisodeId: `seed-strength-${dataType}`, windowStartMs: watch.startMs, windowEndMs: endMs, fetchedAtMs: endMs,
    httpStatus: 200, body: body(points),
  })
  // A minute's average: a warm-up, then up with each set and down with each rest, and 3 minutes of
  // recovery after the end.
  const minutes = (watch.endMs - watch.startMs) / minute
  const during = Array.from({ length: minutes }, (_, k) =>
    Math.round(88 + 30 * (1 - Math.exp(-k / 6)) + 0.12 * k + 10 * Math.sin(k * 1.9)))
  const heartRate = dataTypeById('heart-rate')
  archive('heart-rate', watch.endMs + 3 * minute, [...during, 108, 99, 93].map((bpm, k) => samplePoint({
    payloadKey: heartRate.payloadKey, valuePath: heartRate.valuePath, value: String(bpm),
    physicalTime: new Date(watch.startMs + k * minute).toISOString(), utcOffset: '7200s',
  })))
  const event = (ms, exerciseEventType) =>
    ({ eventTime: new Date(ms).toISOString(), eventUtcOffset: '7200s', exerciseEventType })
  archive('exercise', watch.endMs, [{
    name: 'users/me/dataTypes/exercise/dataPoints/seed-strength',
    dataSource: { platform: 'FITBIT', recordingMethod: 'DERIVED' },
    exercise: {
      interval: {
        startTime: new Date(watch.startMs).toISOString(), startUtcOffset: '7200s',
        endTime: new Date(watch.endMs).toISOString(), endUtcOffset: '7200s',
      },
      exerciseType: 'WEIGHTLIFTING',
      activeDuration: `${minutes * 60}s`,
      exerciseEvents: [event(watch.startMs, 'START'), event(watch.endMs, 'PAUSE'), event(watch.endMs, 'STOP')],
      exerciseMetadata: { hasGps: false },
      metricsSummary: {
        caloriesKcal: 284,
        averageHeartRateBeatsPerMinute: String(Math.round(during.reduce((sum, bpm) => sum + bpm, 0) / during.length)),
      },
    },
  }])

  // What the app sends to POST /api/connect/v1/workouts, through that route's own check and store.
  // Not through the route, which needs a token: the demo's settings would then list one that nobody
  // can revoke there.
  const nowMs = at('19:00')
  const workouts = parseWorkouts({
    workouts: [{
      id: 'demo-1',
      startedAt: `${date}T18:02:00+02:00`,
      endedAt: `${date}T18:50:00+02:00`,
      type: 'STRENGTH_TRAINING',
      title: 'Full body',
      exercises: [
        {
          name: 'Back squat', externalId: 'back-squat', muscles: ['quadriceps', 'glutes'],
          sets: [
            { set: 1, kg: 40, reps: 10, kind: 'warmup' },
            { set: 2, kg: 80, reps: 8, rpe: 7 },
            { set: 3, kg: 80, reps: 8, rpe: 8 },
            { set: 4, kg: 80, reps: 7, rpe: 9 },
          ],
        },
        {
          name: 'Bench press', externalId: 'bench-press', muscles: ['chest', 'triceps'],
          sets: [
            { set: 1, kg: 40, reps: 10, kind: 'warmup' },
            { set: 2, kg: 62.5, reps: 8 },
            { set: 3, kg: 62.5, reps: 7 },
            { set: 4, kg: 62.5, reps: 6 },
          ],
        },
        {
          name: 'One-arm dumbbell row', externalId: 'one-arm-row', muscles: ['back', 'biceps'],
          note: 'Left side first, it is the weaker one',
          sets: [
            { set: 1, kg: 26, reps: 10, side: 'left' },
            { set: 1, kg: 26, reps: 12, side: 'right' },
            { set: 2, kg: 26, reps: 9, side: 'left' },
            { set: 2, kg: 26, reps: 11, side: 'right' },
          ],
        },
        { name: 'Plank', externalId: 'plank', muscles: ['core'], sets: [{ set: 1, seconds: 50 }] },
      ],
    }],
  }, nowMs)
  instance.db.transaction((tx) => {
    new ConnectorWorkouts(tx, new SourceRegistry(instance.db)).write({ personId: PERSON_ID, sourceName: 'My gym app', workouts, nowMs })
  })
}
