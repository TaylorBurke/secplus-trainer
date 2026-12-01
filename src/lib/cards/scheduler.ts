/**
 * FSRS scheduling for one card, wrapping ts-fsrs. Pure: the time is always
 * passed in as epoch ms, so tests run on a fixed clock.
 */
import { createEmptyCard, fsrs, generatorParameters, Rating, type Grade } from 'ts-fsrs'
import { toFsrsCard, toStoredState, type StoredCardState } from './state'

export const CARD_GRADES = ['again', 'hard', 'good', 'easy'] as const
export type CardGrade = (typeof CARD_GRADES)[number]

const RATINGS: Record<CardGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
}

/**
 * Default FSRS weights and 90% target retention. Fuzz spreads cards learned
 * on the same day over nearby days; ts-fsrs seeds it from the review time and
 * the card's state, so the same inputs always give the same result.
 */
const scheduler = fsrs(generatorParameters({ enable_fuzz: true }))

const asCard = (prev: StoredCardState | undefined, now: number) =>
  prev ? toFsrsCard(prev) : createEmptyCard(new Date(now))

/**
 * Applies one grade at `now` and returns the next state. `prev` undefined
 * means the card has never been reviewed.
 */
export function review(
  prev: StoredCardState | undefined,
  grade: CardGrade,
  now: number,
): StoredCardState {
  const rating = RATINGS[grade]
  if (rating === undefined) throw new RangeError(`Unknown grade: ${String(grade)}`)
  const { card } = scheduler.next(asCard(prev, now), new Date(now), rating)
  return toStoredState(card, prev?.firstReview ?? now)
}

/** The state each grade would lead to, for showing the next interval on the grade buttons. */
export function previewReview(
  prev: StoredCardState | undefined,
  now: number,
): Record<CardGrade, StoredCardState> {
  const preview = scheduler.repeat(asCard(prev, now), new Date(now))
  const firstReview = prev?.firstReview ?? now
  return {
    again: toStoredState(preview[Rating.Again].card, firstReview),
    hard: toStoredState(preview[Rating.Hard].card, firstReview),
    good: toStoredState(preview[Rating.Good].card, firstReview),
    easy: toStoredState(preview[Rating.Easy].card, firstReview),
  }
}

/** True if the card has been reviewed and is due at or before `now`. */
export function isDue(state: StoredCardState, now: number): boolean {
  return state.due <= now
}

/**
 * Estimated probability (0 to 1) of recalling the card at `now`; 0 for a card
 * never reviewed.
 */
export function retrievability(state: StoredCardState | undefined, now: number): number {
  if (!state || state.reps === 0) return 0
  return scheduler.get_retrievability(toFsrsCard(state), new Date(now), false)
}
