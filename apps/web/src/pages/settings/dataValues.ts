import { useSession } from '../../auth/session.js'
import { useTranslation } from '../../i18n/index.js'
import { formatSince } from '../../format.js'
import { localToday } from '../../controls/range.js'
import { useConnectorTokens } from '../../data/useConnectorTokens.js'
import { useDataTypes } from '../../data/useDataTypes.js'
import { mcpTokenWorks, useMcpTokens } from '../../data/useMcpTokens.js'
import type { McpTokenRow } from '../../data/useMcpTokens.js'
import { useOverridesList } from '../../data/useOverridesList.js'
import { sourceLabel, useSourceNames } from '../../data/useSourceNames.js'
import { useSourcePriority } from '../../data/useSourcePriority.js'

/**
 * How one of the five lists stands. The row on Settings prints `text`, the page behind it `line`:
 * the same fact, with the noun the row's own name already gives ("5" beside Sources, "5 sources"
 * under the page's title). Both are null while the read is out and after it failed.
 */
export interface SettingsValue {
  text: string | null
  line: string | null
  /** Nothing is synced: the one value of the five that is wrong rather than a choice. */
  bad: boolean
  failed: boolean
}

const WAITING: SettingsValue = { text: null, line: null, bad: false, failed: false }
const FAILED: SettingsValue = { ...WAITING, failed: true }
const same = (text: string, bad = false): SettingsValue => ({ text, line: text, bad, failed: false })

export function useSyncValue(): SettingsValue {
  const { t } = useTranslation()
  const { answer, isError } = useDataTypes()
  if (answer === undefined) return isError ? FAILED : WAITING
  const total = answer.length
  const on = answer.filter((item) => !item.excluded).length
  if (on === 0) return same(t('settings.values.syncNothing'), true)
  return same(on === total ? t('settings.values.syncAll', { total }) : t('settings.values.syncSome', { on, total }))
}

export function useSourcesValue(): SettingsValue {
  const { t, i18n } = useTranslation()
  const session = useSession()
  const names = useSourceNames()
  const priority = useSourcePriority()
  // Devices and apps, as the page behind the row lists them.
  const count = names.groups.length
  if (names.isPending) return WAITING
  if (names.isError && count === 0) return FAILED
  if (count === 0) return same(t('settings.values.sourcesNone'))
  if (priority.isPending) return WAITING
  const line = t('settings.values.devices', { count })
  // Which one goes first is left out when the order could not be read, and says nothing about one alone.
  const highest = priority.data?.order[0]?.sourceId
  const first = highest === undefined ? undefined : names.groups.find((group) => group.sourceIds.includes(highest))
  if (first === undefined || count === 1) return { text: String(count), line, bad: false, failed: false }
  const goesFirst = t('settings.values.goesFirst', { name: sourceLabel(first, t, i18n.language, localToday(session.data?.effectiveTimezone)) })
  return { text: `${count} · ${goesFirst}`, line: `${line} · ${goesFirst}`, bad: false, failed: false }
}

export function useCorrectionsValue(): SettingsValue {
  const { t } = useTranslation()
  const { data, isError } = useOverridesList()
  if (data === undefined) return isError ? FAILED : WAITING
  const count = data.items.length
  if (count === 0) return same(t('settings.values.correctionsNone'))
  return { text: String(count), line: t('settings.values.corrections', { count }), bad: false, failed: false }
}

export function useAiValue(): SettingsValue {
  return useTokensValue(useMcpTokens())
}

export function useAppsValue(): SettingsValue {
  return useTokensValue(useConnectorTokens())
}

function useTokensValue({ data, isError }: { data: { tokens: McpTokenRow[] } | undefined, isError: boolean }): SettingsValue {
  const { t, i18n } = useTranslation()
  const session = useSession()
  if (session.data === undefined) return WAITING
  if (data === undefined) return isError ? FAILED : WAITING
  const nowMs = Date.now()
  const working = data.tokens.filter((token) => mcpTokenWorks(token, nowMs))
  if (working.length === 0) return same(t('settings.values.aiOff'))
  const lastUsed = Math.max(...working.map((token) => token.lastUsedAtMs ?? 0))
  const tokens = t('settings.values.tokens', { count: working.length })
  const used = lastUsed === 0
    ? t('settings.values.neverUsed')
    : t('settings.values.used', { when: formatSince(lastUsed, nowMs, i18n.language) })
  return same(`${tokens} · ${used}`)
}
