// Builds the static demo's fixture set: seeds a throwaway instance, mounts every page of the real
// app against it through demo/capture/record.tsx, and writes what each page asked for into
// demo/capture/out/ as a manifest plus one JSON file per response. Then follows every link of that
// recording (demo/capture/links.tsx).
//
// A script rather than a test, for the same reason build-site.mjs and seed-demo.mjs are: this
// writes real files to a real (throwaway) directory and takes minutes to run, neither of which is
// what a test suite's temp-and-delete-per-case discipline is for. scripts/test/capture-demo.test.ts
// covers the one pure function here (writeCapture) directly, with a synthetic Map; the sweep
// itself has no unit test; running it for real is what `pnpm demo:capture` (this file's own main
// flow, below) is for. See demo/capture/vitest.config.ts's own comment for why the sweep is kept
// out of `pnpm test` entirely rather than merely untested.
//
// Usage: pnpm demo:capture [days]

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Measured 2026-09-13, seeding the default 365 days, after the final review round widened the
 * sweep a second time: two anchor steps back per range preset instead of one (the critical finding
 * that the ControlRow back chevron reached a nothing-recorded anchor in exactly two clicks), and
 * every night and session the default Week and Month lists actually show instead of a hardcoded
 * five of each. 680 files, 7 380 571 bytes (7.0 MB), 79.9s wall clock (seed + rebuild + the whole
 * sweep) - up from the prior widening's measurement (496 files, 6 732 996 bytes, 59.1s), and still
 * comfortably inside the spec's under-40 MB bracket, so the demo keeps the full 365 day span
 * rather than trimming intraday to 90 days or cutting the seed to 180.
 *
 * Re-measured 2026-09-23 at 400 days, then made the default: 748 files, 10 446 037 bytes
 * (10.0 MB). The span grew past a year so the year-over-year comparison has a year earlier to draw:
 * at exactly 365 days ending 6 September, no month on screen had any data twelve months before it,
 * and every tile answered "nothing recorded a year earlier". 400 reaches back to early August of
 * the year before, so September, the default Month view, compares against real days. Still well
 * inside the spec's under-40 MB bracket.
 *
 * Re-measured 2026-09-25 with the per-day strip bands: 1018 files, 10 028 824 bytes (9.6 MB), 64% of
 * the ceiling below. Before them, with the dashboard's days: 1018 files, 9 921 491 bytes (9.5 MB),
 * 178.0s, with five weeks of past glances, their calendar months and every workout those glances
 * link to. The ceiling below was set from the 2026-09-23 figure and is left there: this run sits
 * at 63% of it.
 *
 * Re-measured 2026-09-29 with the night and workout pages: 14 756 966 bytes at 400 days, 94% of the
 * ceiling. Two changes brought it back down. The default span is now 371 days, which starts the
 * seed on 1 September of the year before: the year-over-year comparison on the default Month view
 * needs exactly that September, and the extra month 400 carried only fed a previous-year view that
 * still has data from September on. That alone saved about 0.3 MB (14 480 458 bytes at 371 days),
 * since most of the capture is fixed windows that do not grow with the span. The rest came from
 * demo/capture/compact.ts, which drops the per-point fields of /series no page reads (its own
 * comment lists them). The same run widened the sweep to the phone source Activity's longer
 * ranges offer and to the year-over-year comparison on every range, both of which used to answer
 * "no recorded response". At 371 days: 957 files, 9 686 369 bytes (9.2 MB), 62% of the ceiling
 * below, which is left where it was.
 *
 * Re-measured 2026-09-30 with a routed ride loop (two ride routes beside the three run routes), a
 * trail run and a treadmill run: 787 files, 8 826 480 bytes (8.4 MB), 56% of the ceiling below.
 * The same day, with every Records row's workout mounted (unreachableRecordWorkouts): 811 files,
 * 9 087 751 bytes (8.7 MB), 58% of the ceiling below.
 *
 * Re-measured 2026-09-30 with the phone-only walk (seedArchive's phoneWorkout: five payloads, one
 * workout page filled from the phone's samples): 817 files, 9 134 975 bytes (8.7 MB), 58% of the
 * ceiling below.
 *
 * Re-measured 2026-09-30 after the fill was bounded (the week's and month's Activity rows filled,
 * the totals never): 817 files, 9 140 311 bytes (8.7 MB), 58% of the ceiling below.
 *
 * Re-measured 2026-12-24 with the Nutrition page: 1865 files, 12 430 499 bytes (11.9 MB), 79% of the
 * ceiling below, against 695 files and 9 415 621 bytes just before it. About 2.0 MB of that is the
 * weeks its bars on 3 months and Year link to, over 90 of them with two sources, and 0.3 MB the foods of
 * every day it can open. Every seeded day also got the note read of "Exclude or add a note", which
 * used to miss on all but three days of every overview page.
 *
 * Re-measured 2026-12-25 with the 3 best of every record: 2000 files, 14 993 837 bytes (14.3 MB), 96% of
 * the old ceiling, against 13 264 691 bytes just before it: the workouts of those records, and the best
 * days before the five-week window, each with its night and its workouts.
 *
 * Re-measured 2026-12-25 with the best weeks and months of Records and every workout their Activity
 * pages list: 2064 files, 16 075 116 bytes (15.3 MB), 89% of the ceiling below. Those workouts are
 * 57 files and 0.7 MB of it.
 *
 * Re-measured 2026-12-25 with the Logbook page: 1658 files, 16 096 419 bytes (15.4 MB), 89% of the
 * ceiling below. The whole lists the demo works the logbook out of are 27 KB, and replaced a note and
 * a log per day, 400 files. Its log reaches back 8 weeks, but the dashboard's days stayed at five: with
 * 56 days of dashboards the same capture was 18 092 719 bytes, over the ceiling.
 *
 * Re-measured 2026-12-29 with a strength workout from a connected app: 1766 files, 16 893 020 bytes
 * (16.1 MB), 94% of the ceiling below, against 1720 files and 16 603 668 bytes just before it. Its own
 * pages, of the watch's copy and the app's, are 5 files. The other 41 are the pages read for that app
 * alone, since it is one more choice in the source picker of each.
 *
 * MAX_CAPTURE_BYTES was 15 669 056, 1.5x the 2026-09-23 measurement, until 2026-12-25. It was raised
 * on purpose to 18 000 000: those workouts did not fit under the old one, and the Logbook page still
 * has to. Every percentage above but the last three is of the old ceiling. It stays a ceiling that catches a
 * runaway (a route that starts recording every source separately, say, or a metric catalogue that
 * grows sharply), not one that trips on the ordinary growth a new card or a new day of seeded data adds.
 */
const MAX_CAPTURE_BYTES = 18_000_000

/** The span the published demo seeds when no day count is given. See the measurement above. */
const DEFAULT_DAYS = 371

/**
 * Writes one JSON file per recorded response into `outDir`, plus a manifest mapping each response's
 * canonical URL to the file that holds it. Returns the file count and the total bytes written,
 * including the manifest itself - the number Step 5's measurement is about is the capture's whole
 * footprint on disk, not just the response bodies.
 *
 * The file name is a hash of the URL rather than the URL itself: a URL is not a filename. A slash
 * in it would create a directory nobody asked for (`/sleep/nights?range=week` has one before the
 * query even starts), and truncating or escaping it by hand risks two different urls colliding on
 * the same name - a hash of the whole string does not.
 *
 * Refuses an empty capture rather than writing a manifest with nothing in it: that manifest would
 * still exist, still parse, and would publish a demo where every single page answers "not in the
 * demo" - a broken sweep that looks, from the file system, exactly like a successful one.
 *
 * Clears `outDir` first. Every file name is a hash of its url, so a rerun that still asks the same
 * questions overwrites the same names - but a sweep that asks fewer or different questions than
 * last time (a route renamed, a page that stopped fetching something) would otherwise leave last
 * run's files behind, unreferenced by the new manifest.json and invisible to it, while Task 5's
 * build still copies the whole directory and the byte count this file measures counts them too.
 */
export function writeCapture(outDir, recorded) {
  if (recorded.size === 0) {
    throw new Error('writeCapture refuses to write an empty capture: the sweep recorded nothing')
  }

  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  const manifest = {}
  let bytes = 0
  for (const [url, body] of recorded) {
    const name = `${createHash('sha256').update(url).digest('hex').slice(0, 24)}.json`
    const json = JSON.stringify(body)
    writeFileSync(join(outDir, name), json)
    bytes += Buffer.byteLength(json)
    manifest[url] = name
  }

  const manifestJson = JSON.stringify(manifest)
  writeFileSync(join(outDir, 'manifest.json'), manifestJson)
  bytes += Buffer.byteLength(manifestJson)

  return { files: recorded.size, bytes }
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Run directly (pnpm demo:capture), not imported by a test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url))
  const outDir = join(rootDir, 'demo/capture/out')
  const days = process.argv[2] === undefined ? DEFAULT_DAYS : Number(process.argv[2])
  if (!Number.isInteger(days) || days <= 0) {
    console.error(`days must be a positive whole number, got ${process.argv[2]}`)
    process.exit(1)
  }

  const workDir = mkdtempSync(join(tmpdir(), 'haelan-demo-capture-'))
  const dataDir = join(workDir, 'data')
  // Where record.tsx leaves its report, read back once the recorder process has exited. Not a
  // marked stdout line (an earlier version of this file used one): a pipe's stdout is written
  // asynchronously on Windows, and vitest's own process teardown right after the last test can
  // exit before that final console.log's bytes actually reach the parent's pipe, which loses the
  // line silently on a slow enough run without ever failing loudly. A synchronous file write has
  // no such race. Outside outDir on purpose: outDir is exactly the directory Task 5 copies into
  // the demo bundle, and a stray report file sitting beside manifest.json would ship in it.
  const reportFile = join(workDir, 'report.json')
  const startedMs = performance.now()

  try {
    console.log(`seeding ${days} days into ${dataDir}...`)
    execFileSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/seed-demo.mjs', dataDir, String(days)],
      { cwd: rootDir, stdio: 'inherit' },
    )

    console.log('running the recorder (mounts every page against the seeded instance - this can take several minutes)...')
    try {
      execFileSync(
        process.execPath,
        [join(rootDir, 'node_modules/vitest/vitest.mjs'), 'run', '-c', 'demo/capture/vitest.config.ts', 'record.tsx'],
        {
          cwd: rootDir,
          stdio: 'inherit',
          env: {
            ...process.env,
            HAELAN_DEMO_DATA_DIR: dataDir,
            HAELAN_DEMO_OUT_DIR: outDir,
            HAELAN_DEMO_DAYS: String(days),
            HAELAN_DEMO_REPORT_FILE: reportFile,
          },
        },
      )
    } catch (error) {
      throw new Error(`the recorder failed - see its own output above for which page and why: ${error.message}`)
    }

    if (!existsSync(reportFile)) {
      throw new Error(
        'the recorder exited without writing a report - it should have written one at '
        + `${reportFile} as its very last step, so either it never reached that step or something `
        + 'removed the file after; see its own output above for what actually ran',
      )
    }
    const report = JSON.parse(readFileSync(reportFile, 'utf8'))

    const elapsedMs = Math.round(performance.now() - startedMs)
    console.log(
      `wrote ${report.files} files, ${formatMb(report.bytes)} (${report.bytes} bytes), `
      + `in ${(elapsedMs / 1000).toFixed(1)}s`,
    )

    if (report.bytes > MAX_CAPTURE_BYTES) {
      console.error(
        `the capture is ${formatMb(report.bytes)}, over the ${formatMb(MAX_CAPTURE_BYTES)} ceiling `
        + `(MAX_CAPTURE_BYTES in this file) - this is the runaway guard, not an ordinary size bump; `
        + 're-measure and update the ceiling only after checking why the capture grew this much.',
      )
      process.exit(1)
    }

    console.log('following every link of the recording...')
    try {
      execFileSync(
        process.execPath,
        [join(rootDir, 'node_modules/vitest/vitest.mjs'), 'run', '-c', 'demo/capture/vitest.config.ts', 'links.tsx'],
        { cwd: rootDir, stdio: 'inherit', env: { ...process.env, HAELAN_DEMO_OUT_DIR: outDir } },
      )
    } catch (error) {
      throw new Error(`the demo leads to a page it has not recorded - see the list above: ${error.message}`)
    }
  } finally {
    // Deliberately after the recorder subprocess has exited: it closes the instance (and so the
    // SQLite handle) in its own afterAll before that process's own exit, so by the time
    // execFileSync above returns, nothing still holds `dataDir` open. Removing it any earlier -
    // or from a still-running child - is exactly the EPERM-over-a-real-error trap this
    // repository's rmSync-in-a-finally note describes.
    rmSync(workDir, { recursive: true, force: true })
  }
}
