// The one list of screenshots, read by everything that shows them: the landing page's gallery and
// lightboxes (scripts/build-site.mjs), and the README's screenshot block
// (scripts/sync-readme-screenshots.mjs). Adding a shot here puts it on both surfaces; there is no
// second place to remember.
//
// It is a module rather than a JSON file so it can carry this comment and the ones below. Nothing
// in it is read at build time from the images themselves - a caption is a sentence somebody wrote,
// not something a PNG knows.

/**
 * @typedef {object} Screenshot
 * @property {string} file       Name inside assets/screenshots, published at screenshots/<file>.
 * @property {string} title      The caption, and the name the lightbox is announced under.
 * @property {string} alt        What the image says to somebody who cannot see it. Never empty:
 *                               each shot is a link to its own full-size view, and a link whose
 *                               only content is an image with no alt text is unusable by a screen
 *                               reader, which is why these did not need alt text before and do now.
 * @property {'hero' | 'gallery'} role  Where it sits on the landing page. Exactly one is the hero.
 * @property {'inline' | 'link'} readme Shown full width in the README, or named in the line of
 *                               links beneath. The README is read on a phone as often as not, and
 *                               four full-width screenshots before the first paragraph of prose is
 *                               a wall to scroll past rather than a look at the thing.
 */

/** @type {readonly Screenshot[]} */
export const SCREENSHOTS = [
  {
    file: 'dashboard.png',
    title: 'Dashboard',
    alt: 'The Hælan dashboard on a past day, Wednesday 2 September: a line of what is worth noting, a skin temperature well above the usual; the night\'s time asleep, its sleep stages and the seven nights up to it against your usual, beside a recovery score between resting heart rate and HRV gauges; the day\'s steps, active minutes, distance, active energy, zone minutes and heart rate, beside the week\'s totals and averages.',
    role: 'hero',
    readme: 'inline',
  },
  {
    file: 'activity.png',
    title: 'Activity',
    alt: 'The Activity page for August: the month\'s average daily steps against the usual for a month, with how many days were usual, higher or lower and the busiest day, above active minutes per week, distance, floors and active energy, each against its own usual, and active minutes per day by intensity.',
    role: 'gallery',
    readme: 'inline',
  },
  {
    file: 'night.png',
    title: 'One night',
    alt: 'The page of one night: time asleep against your usual, then efficiency, deep sleep, REM and bedtime, each with the six nights before it, and the night\'s sleep stages from bedtime to waking with its first deep sleep, first REM, sleep cycles and heart rate.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'workout.png',
    title: 'One workout',
    alt: 'The page of one run: its pace against your usual and against the nine runs before it, then distance, moving time, average heart rate and cardio load, and a table that sets this run beside the previous one, your usual and your best. The route and the kilometres begin below.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'records.png',
    title: 'Records',
    alt: 'The Records page: the newest record, 309 metres of climb on a trail run, with a line that steps up each time it was beaten, above the best day for steps, distance, floors, active energy and total calories, and the best week and month for steps and distance.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'recovery.png',
    title: 'Recovery',
    alt: 'The Recovery page for three months: the average recovery index against the usual for three months, with how many days were usual, higher or lower and the highest and lowest day, above resting heart rate, HRV and breathing rate, each against its own usual, and HRV\'s seven-day average against its usual week.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'health.png',
    title: 'Health',
    alt: 'The Health page for August: two of five vitals outside their usual for a month, named, above resting heart rate, HRV, breathing rate, oxygen saturation and skin temperature, each against its own usual, and the oxygen saturation range per day.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'logbook.png',
    title: 'Logbook',
    alt: 'The Logbook: a week of days to choose from, five faces for how the day felt with Good marked, a chip for each kind of event with Caffeine counted once, a box for a note, and the last four weeks drawn as how each day felt and what happened on it.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'sources.png',
    title: 'Sources',
    alt: 'The Sources page in Settings: four devices and apps in the order that decides which one counts, each with how many days it reported. The first row is open, with a field for its name, a choice to show it in the status panel, buttons to move it, and one to merge it with another row.',
    role: 'gallery',
    readme: 'link',
  },
  {
    file: 'android-glance.png',
    title: 'The Android app',
    alt: 'Two pages of the Android app, side by side. The dashboard: a week of days to choose from, a recovery score well below the usual with HRV and resting heart rate, a skin temperature worth noting, last night\'s time asleep with its stages, and the day\'s steps with the seven days up to it. Activity over 30 days: the average steps a day, above the usual, with a bar for each day against the usual range, then active minutes and VO2 max. Both have a button to log something, over a bar with Dashboard, Sleep, Recovery, Activity and More.',
    role: 'gallery',
    readme: 'link',
  },
]

/**
 * The single hero, thrown rather than defaulted: a manifest with two heroes (or none) would
 * otherwise publish a page with two hero images stacked, or one with the hero slot empty, and the
 * mistake would be visible only to whoever opened the site.
 */
export function heroShot() {
  const heroes = SCREENSHOTS.filter((shot) => shot.role === 'hero')
  if (heroes.length !== 1) throw new Error(`expected exactly one hero screenshot, found ${heroes.length}`)
  return heroes[0]
}

/** The rest, in manifest order, which is the order they appear in the gallery. */
export function galleryShots() {
  return SCREENSHOTS.filter((shot) => shot.role === 'gallery')
}
