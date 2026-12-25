import type { ExerciseCategory } from '@haelan/core/exercise-category'
import { Icon } from '../../components/icons.js'
import { CATEGORY_ICONS } from '../activity/SessionRow.js'

/** A sport's glyph beside its name, so nothing for a screen reader. */
export function CategoryIcon({ category }: { category: ExerciseCategory }) {
  return (
    <span className="session-row-icon card-label-icon" data-category={category} aria-hidden="true">
      <Icon name={CATEGORY_ICONS[category]} />
    </span>
  )
}
