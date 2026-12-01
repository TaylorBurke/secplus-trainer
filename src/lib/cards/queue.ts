/**
 * The review queue and its counts. Pure: content, progress and the time are
 * passed in.
 */
import type { Card } from '../content/schema'
import type { Deck } from '../content/assemble'
import { localDateKey } from '../store/progressStore'
import type { CardProgress } from '../store/types'
import { isDue } from './scheduler'
import { parseReviewedState, type StoredCardState } from './state'

/** Daily new-card limit when settings don't set one. */
export const DEFAULT_NEW_CARD_LIMIT = 20

/** Narrows the queue to one deck and/or one exam objective (e.g. "2.4"). */
export interface CardFilter {
  deck?: string
  objective?: string
}

export interface QueueInput extends CardFilter {
  decks: readonly Deck[]
  /** Scheduler state by card ID (see `indexCardStates`); a card without one is new. */
  states: ReadonlyMap<string, StoredCardState>
  /** Epoch ms. */
  now: number
  /** New cards allowed per local day, across all decks (default `DEFAULT_NEW_CARD_LIMIT`). */
  newLimit?: number
}

export interface QueueItem {
  card: Card
  deck: string
  /** Undefined for a new card. */
  state?: StoredCardState
}

export interface DueQueue {
  /** Reviewed cards due now, most overdue first. */
  due: QueueItem[]
  /** New cards allowed today, in deck and content order. */
  new: QueueItem[]
  /** `due` then `new`: the order to study in. */
  items: QueueItem[]
}

export interface CardCounts {
  /** Reviewed cards due now. */
  due: number
  /** New cards that can still be started today (unseen cards, capped by the day's remaining limit). */
  newAvailable: number
  /** Distinct cards last reviewed on today's local date. */
  reviewedToday: number
}

/**
 * Scheduler state by card ID from the store's `cardProgress` records.
 * Records whose state is malformed or never reviewed (including `null`) are
 * left out, so those cards count as new and their next review starts them over.
 */
export function indexCardStates(records: readonly CardProgress[]): Map<string, StoredCardState> {
  const map = new Map<string, StoredCardState>()
  for (const r of records) {
    const s = parseReviewedState(r.fsrs)
    if (s) map.set(r.id, s)
  }
  return map
}

/** Cards first reviewed on the local date of `now`, across every deck. */
export function newCardsStartedToday(
  states: ReadonlyMap<string, StoredCardState>,
  now: number,
): number {
  const today = localDateKey(now)
  let n = 0
  for (const s of states.values()) if (localDateKey(s.firstReview) === today) n++
  return n
}

/** How many more new cards may be started today under `newLimit`. */
export function newCardsRemaining(
  states: ReadonlyMap<string, StoredCardState>,
  now: number,
  newLimit = DEFAULT_NEW_CARD_LIMIT,
): number {
  return Math.max(0, newLimit - newCardsStartedToday(states, now))
}

function* filteredCards(decks: readonly Deck[], filter: CardFilter) {
  for (const d of decks) {
    if (filter.deck !== undefined && d.deck !== filter.deck) continue
    for (const card of d.cards) {
      if (filter.objective !== undefined && card.objective !== filter.objective) continue
      yield { card, deck: d.deck }
    }
  }
}

function split(input: QueueInput) {
  const reviewed: Required<QueueItem>[] = []
  const unseen: QueueItem[] = []
  for (const item of filteredCards(input.decks, input)) {
    const state = input.states.get(item.card.id)
    if (state) reviewed.push({ ...item, state })
    else unseen.push(item)
  }
  return { reviewed, unseen }
}

/**
 * Cards to study at `now`: due cards first (most overdue first, ties by card
 * ID), then new cards up to what is left of today's new-card limit. The limit
 * is shared by all decks, so the filter only narrows which cards are offered.
 * Progress for cards no longer in the content is ignored.
 */
export function buildDueQueue(input: QueueInput): DueQueue {
  const { reviewed, unseen } = split(input)
  const due = reviewed
    .filter((i) => isDue(i.state, input.now))
    .sort((a, b) => a.state.due - b.state.due || (a.card.id < b.card.id ? -1 : 1))
  const fresh = unseen.slice(0, newCardsRemaining(input.states, input.now, input.newLimit))
  return { due, new: fresh, items: [...due, ...fresh] }
}

/** Counts for a deck picker or home screen, with the same filter as the queue. */
export function buildCardCounts(input: QueueInput): CardCounts {
  const { reviewed, unseen } = split(input)
  const today = localDateKey(input.now)
  let due = 0
  let reviewedToday = 0
  for (const { state } of reviewed) {
    if (isDue(state, input.now)) due++
    if (state.lastReview !== null && localDateKey(state.lastReview) === today) reviewedToday++
  }
  const remaining = newCardsRemaining(input.states, input.now, input.newLimit)
  return { due, newAvailable: Math.min(unseen.length, remaining), reviewedToday }
}
