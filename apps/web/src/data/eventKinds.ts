/**
 * Spec section 6's seed set (packages/core/src/db/schema/annotations.ts's own comment on
 * events.kind). A closed list here would contradict the column, which is deliberately not an
 * enum: AnnotatePanel.tsx's own datalist offers these six and accepts anything the reader types
 * past them.
 *
 * Its own file, not owned by AnnotatePanel.tsx: kindLabel below reads the same list to decide
 * whether a stored event's own `kind` is one of the six annotate.event.kinds translates, or free
 * text a reader typed past them, for the lists and panels that print one.
 */
import { SEED_KINDS } from '@haelan/core/event-kinds'
import type { Translate } from '../format.js'

export { SEED_KINDS }

/**
 * The label a reader sees for an event kind: a seed kind's own catalogue string, or the kind
 * exactly as typed when it is a reader's free text past the six seeded ones (the same split this
 * file's own comment above explains for the column itself). One copy for LogPanel.tsx, PresetEditor.tsx, AnnotatePanel.tsx and the Logbook page, so a seventh seed kind cannot
 * be translated in one of them and stay raw text in another.
 */
export function kindLabel(t: Translate, kind: string): string {
  return SEED_KINDS.includes(kind) ? t(`annotate.event.kinds.${kind}`) : kind
}
