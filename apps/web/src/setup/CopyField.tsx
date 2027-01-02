import { useRef, useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { copyText } from '../ui/copyText.js'

/**
 * `value` is always a complete URI. There is no template, no interpolation at render time and
 * nothing for the owner to fill in, which is the whole point of the component: a value the
 * console would reject is never offered here, it is shown as rejected somewhere else.
 */
export function CopyField({ value, label, wrap = false }: {
  value: string
  /** Left out where the line above it says what it is. */
  label?: string
  /** Shows all of it over more lines, for a value that somebody types over by hand. */
  wrap?: boolean
}) {
  const { t } = useTranslation()
  const shown = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <>
      <div className="copy-field" data-wrap={wrap || undefined}>
        {label !== undefined && <span className="label">{label}</span>}
        <code className="copy-value" ref={shown}>{value}</code>
        <button
          type="button"
          className="button"
          data-copy-for={value}
          onClick={() => { void copyText(value, shown.current!).then(setCopied) }}
        >
          {copied === null ? t('setup.copyField.copy') : copied ? t('setup.copyField.copied') : t('setup.copyField.failed')}
        </button>
      </div>
      {copied === false && <p className="field-hint" role="status">{t('setup.copyField.byHand')}</p>}
    </>
  )
}
