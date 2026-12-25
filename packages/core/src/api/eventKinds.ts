// The kinds a person's quick-log chips start from, and the rules a saved list must keep. Browser
// safe, and reached by apps/web through the `@haelan/core/event-kinds` subpath, so the chart panel,
// the Logbook page and the server share one list and one set of rules.

/** In chip order. Each has an `annotate.event.kinds.*` translation in the web app. */
export const SEED_KINDS: readonly string[] = [
  'illness', 'travel', 'alcohol', 'medication', 'injury', 'caffeine',
  'meditation', 'sauna', 'reading', 'screen_free', 'stretching',
]

/**
 * The local days a person may enter something on: an event, a note, a mood, a correction. No one
 * means a day outside them: a date field lets a year be typed as 202 or 20206, and the entry then
 * lies far from the day meant. Only writes are held to them; a day stored earlier is still read and
 * removed. A birthday shares the first one.
 */
export const FIRST_ENTRY_DAY = '1900-01-01'
export const LAST_ENTRY_DAY = '2099-12-31'

export const MAX_PRESETS = 16
export const MAX_PRESET_LENGTH = 40

/** The trimmed list, or an Error naming the first problem (1-based). An empty list is allowed. */
export function validatePresets(input: unknown): string[] {
  if (!Array.isArray(input)) throw new Error('kinds must be an array of text')
  if (input.length > MAX_PRESETS) throw new Error(`kinds holds at most ${MAX_PRESETS}`)
  const seen = new Set<string>()
  return input.map((raw, i) => {
    if (typeof raw !== 'string') throw new Error(`kind ${i + 1} must be text`)
    const kind = raw.trim()
    if (kind === '') throw new Error(`kind ${i + 1} is empty`)
    if (kind.length > MAX_PRESET_LENGTH) throw new Error(`kind ${i + 1} is longer than ${MAX_PRESET_LENGTH} characters`)
    const key = kind.toLowerCase()
    if (seen.has(key)) throw new Error(`kind ${i + 1} repeats "${kind.toLowerCase()}"`)
    seen.add(key)
    return kind
  })
}

/**
 * The chip an event counts under: the one with the same name whatever its capitals, the way chip
 * names are kept unique, or the event's own spelling when there is none.
 */
export function kindMatcher(presets: readonly string[]): (kind: string) => string {
  const presetByKey = new Map(presets.map((preset) => [preset.toLowerCase(), preset]))
  return (kind) => presetByKey.get(kind.toLowerCase()) ?? kind
}
