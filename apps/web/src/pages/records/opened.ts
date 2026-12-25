/** Where a record's panel hangs: at its tile, or under the pace chart its point was pressed in. */
export type OpenedAt = 'tile' | 'chart'

/** The one open record, by its key (recordKey). */
export type Opened = { key: string, at: OpenedAt } | null

/** What every card with records in it takes from the page. */
export interface PanelProps {
  /** The page's first day, where every tile's small history starts. */
  from: string
  today: string
  opened: Opened
  onOpen: (key: string, at: OpenedAt) => void
  onClose: () => void
}
