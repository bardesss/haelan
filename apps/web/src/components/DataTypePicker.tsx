import { useTranslation } from '../i18n/index.js'
import type { DataTypeChoice } from '../data/useDataTypes.js'
import { dataTypeName } from '../data/dataTypeName.js'

/**
 * One checkbox per catalogue type the sync engine can fetch, checked when the type is being
 * synced for this person.
 *
 * The route this reads from (and writes back to) keeps exclusions, not inclusions --
 * ExcludedDataTypeStore's own vocabulary, so a catalogue type added later syncs for everyone by
 * default rather than needing every person's row updated to include it. A reader of this control
 * thinks the other way around ("is my step count being synced"), so the excluded-to-checked flip
 * happens exactly once, here: Settings wires this component to the mutation without knowing the
 * inversion exists.
 */
export function DataTypePicker({ items, excluded, onChange, disabled }: {
  items: readonly DataTypeChoice[]
  excluded: string[]
  onChange: (excluded: string[]) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const excludedSet = new Set(excluded)
  const allOff = items.length > 0 && items.every((item) => excludedSet.has(item.id))

  const toggle = (id: string, checked: boolean): void => {
    if (disabled) return
    const next = checked ? excluded.filter((existing) => existing !== id) : [...excluded, id]
    onChange(next)
  }

  return (
    <div className="data-type-picker">
      {allOff && <p className="field-hint">{t('settings.dataTypes.allOff')}</p>}
      <ul className="data-type-list">
        {items.map((item) => (
          <li key={item.id} className="data-type-row">
            <label>
              <input
                type="checkbox"
                checked={!excludedSet.has(item.id)}
                // Not `disabled`, which would take the focus from the box that was just pressed.
                aria-disabled={disabled || undefined}
                onChange={(e) => toggle(item.id, e.currentTarget.checked)}
              />
              <span className="data-type-label">{dataTypeName(t, item.id)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}
