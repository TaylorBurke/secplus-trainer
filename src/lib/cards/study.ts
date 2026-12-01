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
  DEFAULT_NEW_CARD_LIMIT,
  indexCardStates,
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

/** The daily new-card limit from settings, or `DEFAULT_NEW_CARD_LIMIT`. */
export async function getNewCardLimit(store: ProgressStore): Promise<number> {
  return (await store.getSettings())?.newCardLimit ?? DEFAULT_NEW_CARD_LIMIT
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

/**
 * Grades a card at `now`: saves its next scheduler state and adds one to
 * today's card activity.
 */
export async function rateCard(
  store: ProgressStore,
  cardId: string,
  grade: CardGrade,
  now: number = Date.now(),
): Promise<RateResult> {
  const previous = parseReviewedState((await store.get('cardProgress', cardId))?.fsrs)
  const next = review(previous, grade, now)
  const record = await store.saveCardProgress(cardId, next)
  await store.recordActivity('cards', 1, now)
  return { previous, next, record }
}
