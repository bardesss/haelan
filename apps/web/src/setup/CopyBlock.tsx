import { useRef, useState } from 'react'
import { useTranslation } from '../i18n/index.js'
import { copyText } from '../ui/copyText.js'

/** A whole file to copy, under its name. CopyField is for a value of one line. */
export function CopyBlock({ name, value }: { name: string, value: string }) {
  const { t } = useTranslation()
  const shown = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState<boolean | null>(null)
  const action = copied === null ? t('setup.copyField.copy') : copied ? t('setup.copyField.copied') : t('setup.copyField.failed')
  return (
    <>
      <div className="copy-block">
        <div className="copy-block-head">
          <span>{name}</span>
          <button type="button" className="button" aria-label={`${action} ${name}`}
            onClick={() => { void copyText(value, shown.current!).then(setCopied) }}>
            {action}
          </button>
        </div>
        {/* Focusable, so that a keyboard can scroll a long line into view. */}
        <pre ref={shown} tabIndex={0} aria-label={name}>{value}</pre>
      </div>
      {copied === false && <p className="field-hint" role="status">{t('setup.copyField.byHand')}</p>}
    </>
  )
}
