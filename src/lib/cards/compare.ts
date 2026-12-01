/**
 * Comparing and counting card state for the review UI. Pure.
 */
import type { Deck } from '../content/assemble'
import type { CardFilter } from './queue'
import { parseReviewedState, type StoredCardState } from './state'

const canonical = (s: StoredCardState | undefined) =>
  s === undefined
    ? 'none'
    : JSON.stringify(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/**
 * True if two stored values mean the same card state: both parsed the way the
 * scheduler reads them (so null, undefined and a never-reviewed state are all
 * "new"), and compared field by field regardless of key order.
 */
export function sameCardState(a: unknown, b: unknown): boolean {
  return canonical(parseReviewedState(a)) === canonical(parseReviewedState(b))
}

/** Cards matching `filter` that have never been reviewed, whatever the daily new-card limit. */
export function countUnseen(
  decks: readonly Deck[],
  states: ReadonlyMap<string, StoredCardState>,
  filter: CardFilter = {},
): number {
  let n = 0
  for (const d of decks) {
    if (filter.deck !== undefined && d.deck !== filter.deck) continue
    for (const card of d.cards) {
      if (filter.objective !== undefined && card.objective !== filter.objective) continue
      if (!states.has(card.id)) n++
    }
  }
  return n
}
