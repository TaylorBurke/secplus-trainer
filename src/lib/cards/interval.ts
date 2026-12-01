/**
 * Display helpers for the review UI. Pure: the time is passed in.
 */
import type { Deck } from '../content/assemble'
import type { StoredCardState } from './state'
import type { CardFilter } from './queue'
import { isDue } from './scheduler'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/**
 * A short label for a span of time, as shown on the grade buttons: "<1m",
 * "10m", "5h", "3d", "2mo", "1.5y". Rounds to the nearest unit and never
 * shows a unit that rounds up to the next one ("60m" becomes "1h").
 */
export function formatInterval(ms: number): string {
  if (!Number.isFinite(ms) || ms < MIN) return '<1m'
  const minutes = Math.round(ms / MIN)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(ms / HOUR)
  if (hours < 24) return `${hours}h`
  const days = Math.round(ms / DAY)
  if (days < 30) return `${days}d`
  const months = Math.round(days / 30)
  if (months < 12) return `${months}mo`
  const years = Math.round((days / 365) * 10) / 10
  return `${years}y`
}

/**
 * Earliest due time after `now` among reviewed cards (matching `filter`), or
 * undefined if none is scheduled in the future.
 */
export function nextDueTime(
  decks: readonly Deck[],
  states: ReadonlyMap<string, StoredCardState>,
  now: number,
  filter: CardFilter = {},
): number | undefined {
  let next: number | undefined
  for (const d of decks) {
    if (filter.deck !== undefined && d.deck !== filter.deck) continue
    for (const card of d.cards) {
      if (filter.objective !== undefined && card.objective !== filter.objective) continue
      const s = states.get(card.id)
      if (!s || isDue(s, now)) continue
      if (next === undefined || s.due < next) next = s.due
    }
  }
  return next
}
