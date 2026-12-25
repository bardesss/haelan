import type { LogbookSource } from '../api/logbook.ts'
import { MAX_LOCAL_DATE, MIN_LOCAL_DATE } from '../derive/localDay.ts'
import { quickLogPresetsOf, type PersonRow } from '../store/people.ts'
import type { EventStore } from '../store/events.ts'
import type { MoodStore } from '../store/moods.ts'
import type { NoteStore } from '../store/notes.ts'

/**
 * Everything one person logged, for overviewOf and pageOf. The whole record on every read: each row
 * was typed or tapped by hand, so it stays small, and the first logged day, a search and "show older
 * days" all need more than a window of it.
 */
export function readLogbookSource(
  stores: { notes: NoteStore, events: EventStore, moods: MoodStore },
  person: Pick<PersonRow, 'id' | 'quickLogPresets'>,
): LogbookSource {
  return {
    moods: stores.moods.listFor(person.id, MIN_LOCAL_DATE, MAX_LOCAL_DATE),
    notes: stores.notes.listFor(person.id, MIN_LOCAL_DATE, MAX_LOCAL_DATE),
    events: stores.events.listFor(person.id, MIN_LOCAL_DATE, MAX_LOCAL_DATE),
    presets: quickLogPresetsOf(person),
  }
}
