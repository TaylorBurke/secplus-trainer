/**
 * Card study backed by the progress store: read the queue and counts, and
 * record grades. Every function takes `now` (epoch ms, default the current
 * time) so tests can pin the clock.
 */
import type { Deck } from '../content/assemble'
import type { ProgressStore } from '../store/progressStore'
import type { CardProgress } from '../store/types'
import {
  buildDueQueue,
  buildCardCounts,
  indexCardStates,
  normaliseNewCardLimit,
  type CardCounts,
  type CardFilter,
  type DueQueue,
} from './queue'
import { review, type CardGrade } from './scheduler'
import { parseReviewedState, type StoredCardState } from './state'

export interface StudyOptions extends CardFilter {
  /** Epoch ms; defaults to `Date.now()`. */
  now?: number
  /** Overrides the daily new-card limit from settings. */
  newLimit?: number
}

/**
 * The daily new-card limit from settings, or `DEFAULT_NEW_CARD_LIMIT` if it
 * is unset or not a non-negative integer.
 */
export async function getNewCardLimit(store: ProgressStore): Promise<number> {
  return normaliseNewCardLimit((await store.getSettings())?.newCardLimit)
}

async function queueInput(store: ProgressStore, decks: readonly Deck[], opts: StudyOptions) {
  const [records, newLimit] = await Promise.all([
    store.list('cardProgress'),
    opts.newLimit ?? getNewCardLimit(store),
  ])
  return {
    decks,
    states: indexCardStates(records),
    now: opts.now ?? Date.now(),
    newLimit,
    deck: opts.deck,
    objective: opts.objective,
  }
}

/** The study queue at `now`: due cards, then new cards within today's limit. */
export async function dueQueue(
  store: ProgressStore,
  decks: readonly Deck[],
  opts: StudyOptions = {},
): Promise<DueQueue> {
  return buildDueQueue(await queueInput(store, decks, opts))
}

/** Due now, new available and reviewed today, for the same filter as `dueQueue`. */
export async function cardCounts(
  store: ProgressStore,
  decks: readonly Deck[],
  opts: StudyOptions = {},
): Promise<CardCounts> {
  return buildCardCounts(await queueInput(store, decks, opts))
}

/** The card is already being graded (for example a double tap); the second grade was not applied. */
export class CardReviewInProgressError extends Error {
  constructor(readonly cardId: string) {
    super(`Card ${cardId} is already being graded`)
    this.name = 'CardReviewInProgressError'
  }
}

/**
 * The card's stored state is no longer the one the grade was decided on (it
 * was graded in another tab, or the same grade was sent twice); nothing was
 * written. Reload the queue and carry on.
 */
export class CardChangedError extends Error {
  constructor(readonly cardId: string) {
    super(`Card ${cardId} changed since it was shown`)
    this.name = 'CardChangedError'
  }
}

export interface RateOptions {
  /** Epoch ms; defaults to `Date.now()`. */
  now?: number
  /**
   * The state the grade was decided on: pass the queue item's `state` as is
   * (undefined or null means a new card). If the stored state differs when
   * the write happens, nothing is written and `CardChangedError` is thrown.
   * Leave the key out entirely to grade whatever is stored.
   */
  expected?: StoredCardState | null
}

export interface RateResult {
  /**
   * State before this grade (undefined for a new card). To undo, save it back
   * with `store.saveCardProgress(id, previous ?? null)`; a `null` state reads
   * as a new card. The activity count is not taken back.
   */
  previous?: StoredCardState
  next: StoredCardState
  record: CardProgress
}

const sameState = (a: StoredCardState | undefined, b: StoredCardState | null | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(parseReviewedState(b) ?? null)

/** Card IDs being graded right now, per store. */
const inFlight = new WeakMap<ProgressStore, Set<string>>()

/**
 * Grades a card: saves its next scheduler state and adds one to today's card
 * activity, both in one store transaction, so a failure writes neither and a
 * retry is safe. A second call for the same card while one is running is
 * rejected with `CardReviewInProgressError`; pass `expected` to also reject a
 * grade whose card changed since it was shown (`CardChangedError`).
 */
export async function rateCard(
  store: ProgressStore,
  cardId: string,
  grade: CardGrade,
  opts: RateOptions = {},
): Promise<RateResult> {
  const now = opts.now ?? Date.now()
  const check = Object.hasOwn(opts, 'expected')
  let ids = inFlight.get(store)
  if (!ids) inFlight.set(store, (ids = new Set()))
  if (ids.has(cardId)) throw new CardReviewInProgressError(cardId)
  ids.add(cardId)
  try {
    let previous: StoredCardState | undefined
    let next: StoredCardState | undefined
    const record = await store.reviewCardProgress(
      cardId,
      (stored) => {
        previous = parseReviewedState(stored)
        if (check && !sameState(previous, opts.expected)) {
          throw new CardChangedError(cardId)
        }
        next = review(previous, grade, now)
        return next
      },
      now,
    )
    return { previous, next: next!, record }
  } finally {
    ids.delete(cardId)
  }
}
