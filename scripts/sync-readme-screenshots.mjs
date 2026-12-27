// Writes the README's two screenshot blocks from scripts/screenshots.mjs, the same list the landing
// page is built from: the website's at the top, and the phone's in the section on the app.
//
// Usage: pnpm readme:screenshots
//
// Do not hand edit what is between the markers in README.md: scripts/test/screenshots.test.ts
// regenerates it and fails when it disagrees with what is checked in. Change the manifest, run the
// script, commit the result - the same arrangement TOOLS.md and `pnpm docs:tools` already use.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { attr } from './build-site.mjs'
import { SCREENSHOTS } from './screenshots.mjs'
import { joinWords, numberWord } from './number-words.mjs'

const START = '<!-- screenshots:start -->'
const END = '<!-- screenshots:end -->'
const APP_START = '<!-- app-screenshots:start -->'
const APP_END = '<!-- app-screenshots:end -->'

// Four of these fit beside each other in GitHub's column on a wide screen. On a phone they wrap and
// stay this wide; a percentage would keep them in a row there, each too small to read.
const PHONE_WIDTH = 200

// What the rest of README.md wraps at. A generated block that runs to one 300 character line turns
// every future edit near it into an unreadable diff, so this one wraps like its neighbours.
const WIDTH = 100

/**
 * The sentence's words, with a link's text kept whole: `[Log panel](assets/…png)` is one word
 * however many spaces its text holds. Splitting inside the brackets is harmless to markdown, which
 * joins the lines again, but it breaks a link's name across two lines of the diff, and a title
 * with a space in it used to do exactly that.
 */
function words(sentence) {
  const out = []
  let open = null
  for (const word of sentence.split(' ')) {
    const joined = open === null ? word : `${open} ${word}`
    // Unbalanced brackets so far: inside a link's text, so the next word joins this one.
    const depth = [...joined].reduce((d, c) => d + (c === '[' ? 1 : c === ']' ? -1 : 0), 0)
    if (depth > 0) open = joined
    else {
      out.push(joined)
      open = null
    }
  }
  if (open !== null) out.push(open)
  return out
}

/**
 * Greedy wrap at spaces, never inside a link's text ([words]). A word longer than the width goes
 * over it rather than being broken.
 */
export function wrap(sentence) {
  const lines = ['']
  for (const word of words(sentence)) {
    const line = lines.at(-1)
    if (line === '') lines[lines.length - 1] = word
    else if (line.length + 1 + word.length <= WIDTH) lines[lines.length - 1] = `${line} ${word}`
    else lines.push(word)
  }
  return lines.join('\n')
}

/** How many shots a block shows, and that nobody's health is in them. */
function generated(count) {
  return `All ${numberWord(count)} show generated data, not anybody's real health history.`
}

/**
 * The block at the top, without its markers, ending in the newline that separates it from the closing
 * marker.
 *
 * The markdown alt text is the manifest's full sentence rather than the caption it used to be.
 * GitHub renders alt text to whoever cannot see the image, and "The Dashboard" told them only that
 * a dashboard exists.
 */
export function readmeScreenshots() {
  const inline = SCREENSHOTS.filter((shot) => shot.readme === 'inline')
  const linked = SCREENSHOTS.filter((shot) => shot.readme === 'link')

  const images = inline.map((shot) => `![${shot.alt}](assets/screenshots/${shot.file})`).join('\n\n')

  // Four full-width screenshots stacked before the first paragraph is a wall to scroll past on a
  // phone, so the rest are named in a line of links instead - said here rather than left for a
  // reader to infer from the manifest's `readme` field.
  const above = `${joinWords(inline.map((shot) => shot.title))} above`
  const rest = linked.length > 0
    ? `; ${joinWords(linked.map((shot) => `[${shot.title}](assets/screenshots/${shot.file})`))} as well`
    : ''

  return `${images}\n\n${wrap(`<sub>${above}${rest}. ${generated(inline.length + linked.length)}</sub>`)}\n`
}

// Under the row, because the picture of an activity shows streets not everybody sees.
const MAP_NOTE = 'The streets under a route are off until an admin turns the map on.'

/**
 * The row of phones, without its markers. HTML rather than markdown images, which take no width: at
 * their own 720 pixels these would stand below each other.
 */
export function readmeAppScreenshots() {
  const shots = SCREENSHOTS.filter((shot) => shot.readme === 'app')
  const images = shots
    .map((shot) => `  <img src="assets/screenshots/${shot.file}" width="${PHONE_WIDTH}" alt="${attr(shot.alt)}">`)
    .join('\n')
  const names = joinWords(shots.map((shot) => shot.title))
  return `<p>\n${images}\n</p>\n\n${wrap(`<sub>${names}. ${generated(shots.length)} ${MAP_NOTE}</sub>`)}\n`
}

function replaceBlock(readme, open, close, block) {
  const start = readme.indexOf(open)
  const end = readme.indexOf(close)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README.md has no ${open} / ${close} block to write into`)
  }
  return readme.slice(0, start + open.length) + '\n' + block + readme.slice(end)
}

/** Replaces the marked blocks in `readme` in place, leaving every other byte alone. */
export function render(readme) {
  return replaceBlock(replaceBlock(readme, START, END, readmeScreenshots()), APP_START, APP_END, readmeAppScreenshots())
}

// Run directly (pnpm readme:screenshots), not imported by a test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = fileURLToPath(new URL('../README.md', import.meta.url))
  const before = readFileSync(path, 'utf8')
  const after = render(before)
  writeFileSync(path, after)
  console.log(after === before ? 'README.md screenshot blocks were already current' : 'rewrote the README.md screenshot blocks')
}
