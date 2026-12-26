import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { useBackfillHorizon, useSaveBackfillHorizon } from '../data/useBackfillHorizon.js'
import type { BackfillHorizon } from '../data/useBackfillHorizon.js'
import { useTranslation } from '../i18n/index.js'
import { useRefusal } from '../refusal.js'
import { RowForm, SettingRow, failedRead } from './SettingRow.js'

const years = (days: number): number => Math.round(days / 365)

/** How many years of history haelan asks Google for. For an admin: it counts for everyone here. */
export function HorizonRow({ level, lead }: { level?: 2 | 3, lead?: ReactNode }) {
  const { t } = useTranslation()
  const query = useBackfillHorizon()
  return (
    <SettingRow id="how-far-back" name={t('horizon.name')} level={level} lead={lead} failed={failedRead(query)}
      value={query.data && t('horizon.years', { count: years(query.data.days) })}>
      {() => <HorizonForm stored={query.data!} />}
    </SettingRow>
  )
}

function HorizonForm({ stored }: { stored: BackfillHorizon }) {
  const { t } = useTranslation()
  const say = useRefusal()
  const group = useId()
  const save = useSaveBackfillHorizon()
  const [draft, setDraft] = useState<number | null>(null)
  const days = draft ?? stored.days
  return (
    <RowForm changed={days !== stored.days} saving={save.isPending} saved={save.isSuccess} refusal={say(save.error)}
      onSave={() => save.mutate({ days }, { onSuccess: () => setDraft((now) => now === days ? null : now) })}
      onCancel={() => { setDraft(null); save.reset() }}>
      <fieldset className="pick-row">
        <legend className="sr-only">{t('horizon.name')}</legend>
        {stored.choices.map((choice) => (
          <label className="button pick" key={choice}>
            <input className="sr-only" type="radio" name={group} value={choice} checked={choice === days} onChange={() => setDraft(choice)} />
            {t('horizon.years', { count: years(choice) })}
          </label>
        ))}
      </fieldset>
      <p className="field-hint">{t('horizon.detail')}</p>
    </RowForm>
  )
}
