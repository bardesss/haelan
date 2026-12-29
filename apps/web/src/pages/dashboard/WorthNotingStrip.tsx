import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.js'
import { Card } from '../../components/Card.js'
import { Icon } from '../../components/icons.js'
import { Link, canOpen } from '../../router.js'
import type { Glance } from '../../data/useGlance.js'
import { worthNotingLines } from './worthNotingText.js'

/**
 * What is unusual about the day, above the cards, and nothing at all on an ordinary one: no card and
 * no gap. One line of links, and on a phone a row per item (app.css). It says what stands out and not
 * whether that is good or bad, so it takes no tone. An item whose page cannot be opened (canOpen)
 * keeps its row and its words, without the link and its arrow.
 */
export function WorthNotingStrip({ glance }: { glance: Glance }): ReactNode {
  const { t, i18n } = useTranslation()
  const lines = worthNotingLines(glance.worthNoting, { t, language: i18n.language, today: glance.today }, (key) => i18n.exists(key))
  if (lines.length === 0) return null
  return (
    <Card span={12} label={t('glance.worthNoting.label')}>
      <ul className="worth-noting">
        {lines.map(({ key, name, value, note, to }) => {
          // The spaces are part of the text, so a screen reader hears one sentence.
          const words = (
            <span className="worth-noting-words">
              <span>{name}</span> <strong>{value}</strong> <span className="worth-noting-note">{note}</span>
            </span>
          )
          return (
            <li key={key}>
              {canOpen(to) ? (
                <Link to={to} className="worth-noting-link">
                  {words}
                  <span className="worth-noting-go" aria-hidden="true"><Icon name="chevronRight" /></span>
                </Link>
              ) : <span className="worth-noting-link">{words}</span>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
