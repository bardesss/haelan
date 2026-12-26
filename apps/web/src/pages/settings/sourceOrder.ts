/**
 * Groups of sources in the order that wins. The page works this out itself from the order it has,
 * so the rows move the moment a move is saved and not only once the groups were read again.
 */

interface Grouped { sourceIds: string[] }

export function arrange<G extends Grouped>(groups: readonly G[], order: readonly string[]): {
  /** Each at the place of its highest source. */
  placed: G[]
  /** None of their sources is in the order. */
  unplaced: G[]
  /** Of some group the sources do not stand together, so a move brings them together. */
  spread: boolean
} {
  const place = new Map(order.map((id, at) => [id, at]))
  const placeOf = (id: string): number => place.get(id) ?? order.length
  const sorted = groups.map((group) => ({ ...group, sourceIds: [...group.sourceIds].sort((a, b) => placeOf(a) - placeOf(b)) }))
  const placed = sorted.filter((group) => place.has(group.sourceIds[0]!))
    .sort((a, b) => placeOf(a.sourceIds[0]!) - placeOf(b.sourceIds[0]!))

  const known = new Set(placed.flatMap((group) => group.sourceIds).filter((id) => place.has(id)))
  const asShown = placed.flatMap((group) => group.sourceIds.filter((id) => place.has(id)))
  return {
    placed,
    unplaced: sorted.filter((group) => !place.has(group.sourceIds[0]!)),
    spread: order.filter((id) => known.has(id)).some((id, at) => id !== asShown[at]),
  }
}

/** The whole list for one step up or down: as shown, every group's sources together. */
export function orderAfterMove(placed: readonly Grouped[], order: readonly string[], at: number, by: -1 | 1): string[] {
  const next = [...placed]
  const [moved] = next.splice(at, 1)
  next.splice(at + by, 0, moved!)
  const ids = next.flatMap((group) => group.sourceIds)
  // One that arrived since the groups were read stays behind the source it follows, where the server
  // put it: right after the rest of its device. The server refuses a list without it.
  order.forEach((id, place) => {
    if (!ids.includes(id)) ids.splice(place === 0 ? 0 : ids.indexOf(order[place - 1]!) + 1, 0, id)
  })
  return ids
}
