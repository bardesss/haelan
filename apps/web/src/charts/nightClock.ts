import { formatClock } from '../format.js'

const MINUTE_MS = 60_000

/** What a night's own clock is read from: Night and GlanceSleep both carry it. */
export interface NightClock {
  startMs: number
  startOffsetMinutes: number
  endOffsetMinutes: number
  offsetChangeAtMs?: number | null
}

/**
 * The offset a moment of a night is read under: the start's until the clocks change, the end's from
 * that instant on. With no known instant the whole night keeps the start's, one clock throughout
 * rather than a switch at a moment nobody recorded.
 */
export function nightOffsetAt(night: NightClock, utcMs: number): number {
  const change = night.offsetChangeAtMs ?? null
  return change !== null && utcMs >= change ? night.endOffsetMinutes : night.startOffsetMinutes
}

/** A clock change inside a night, in the hypnogram's frame: milliseconds from the night's start. */
export interface ClockChange {
  atMs: number
  /** How far the clock moved: 60 in spring, -60 in autumn. */
  shiftMinutes: number
}

/** The night's clock change for the hypnogram, null on a night without a known one. */
export function clockChangeOf(night: NightClock): ClockChange | null {
  const change = night.offsetChangeAtMs ?? null
  return change === null ? null
    : { atMs: change - night.startMs, shiftMinutes: night.endOffsetMinutes - night.startOffsetMinutes }
}

/** The clock time `ms` into a night that began at clock minute `origin`. */
export function clockInto(origin: number, ms: number, change: ClockChange | null): string {
  return formatClock(origin + ms / MINUTE_MS + (change !== null && ms >= change.atMs ? change.shiftMinutes : 0))
}
