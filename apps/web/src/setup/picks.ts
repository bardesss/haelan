/** What somebody ticked on "Where does your data come from?". */
export interface Picks { google: boolean, phone: boolean }

const KEY = 'haelan.setup.picks'
/** What the browser would not keep, so that it lasts at least until a reload. */
let unkept: Picks | null = null

/** Kept for this tab only, and only to count the steps and to tick the same cards again on Back. */
export function readPicks(): Picks | null {
  if (unkept !== null) return unkept
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Picks> | null
    if (typeof kept?.google !== 'boolean' || typeof kept.phone !== 'boolean') return null
    return { google: kept.google, phone: kept.phone }
  } catch {
    return null
  }
}

export function savePicks(picks: Picks): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(picks))
    unkept = null
  } catch {
    unkept = picks
  }
}

/** For the next person in this tab. */
export function forgetPicks(): void {
  unkept = null
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // Nothing was kept there either.
  }
}

/** "Step n of `of`"; the total is null while it is not known. A screen counts itself as picked:
 *  its address can be opened without having ticked its card. */
export function stepLabel(screen: 'account' | 'sources' | 'google' | 'phone', picks: Picks | null): { n: number, of: number | null } {
  if (screen === 'account') return { n: 1, of: null }
  if (screen === 'sources') return { n: 2, of: null }
  if (picks === null) return { n: 3, of: null }
  const google = picks.google || screen === 'google'
  const phone = picks.phone || screen === 'phone'
  return { n: screen === 'phone' && google ? 4 : 3, of: 2 + Number(google) + Number(phone) }
}
