/**
 * Card scheduler state as it is kept in the progress store, and conversion to
 * and from ts-fsrs's `Card`.
 *
 * The store only accepts plain JSON (a `Date` would silently become a string
 * on save and break the round trip through export/import), so the stored form
 * keeps every field of the ts-fsrs v5 `Card` with dates as epoch ms, plus a
 * format version and the time of the card's first review.
 */
import { State, type Card as FsrsCard } from 'ts-fsrs'

/** Version of the `StoredCardState` layout; bump it and convert old records if it changes. */
export const CARD_STATE_VERSION = 1

/** FSRS learning state: 0 new, 1 learning, 2 review, 3 relearning (ts-fsrs `State`). */
export type CardLearningState = 0 | 1 | 2 | 3

/**
 * One card's scheduler state, stored as `cardProgress.fsrs`. A `type` alias
 * (not an interface) so it is assignable to `JsonValue`.
 */
export type StoredCardState = {
  v: typeof CARD_STATE_VERSION
  /** Epoch ms when the card is next due. */
  due: number
  stability: number
  difficulty: number
  /** Kept for a lossless round trip; ts-fsrs v5 still reads it. */
  elapsedDays: number
  scheduledDays: number
  learningSteps: number
  reps: number
  lapses: number
  state: CardLearningState
  /** Epoch ms of the latest review, or null if never reviewed. */
  lastReview: number | null
  /** Epoch ms of the first review; counts the card against that day's new-card limit. */
  firstReview: number
}

// Same rules as the store's validators, inlined so this module (and the
// scheduler) can be used without loading the store.
/** Epoch ms: a non-negative safe integer. */
const isTimestamp = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
const isCount = isTimestamp

const toMs = (name: string, d: Date): number => {
  const ms = d.getTime()
  if (!isTimestamp(ms)) throw new RangeError(`Card ${name} is not a valid date`)
  return ms
}

/** Converts a ts-fsrs `Card` into the stored form. */
export function toStoredState(card: FsrsCard, firstReview: number): StoredCardState {
  if (!isTimestamp(firstReview)) throw new RangeError('firstReview must be epoch ms')
  const stored: StoredCardState = {
    v: CARD_STATE_VERSION,
    due: toMs('due', card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as CardLearningState,
    lastReview: card.last_review ? toMs('last_review', card.last_review) : null,
    firstReview,
  }
  if (!parseStoredState(stored)) throw new RangeError('Card scheduler state is out of range')
  return stored
}

/** Converts the stored form back into a ts-fsrs `Card`. */
export function toFsrsCard(s: StoredCardState): FsrsCard {
  const card: FsrsCard = {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsedDays,
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state as State,
  }
  if (s.lastReview !== null) card.last_review = new Date(s.lastReview)
  return card
}

const isNonNegative = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0

const isLearningState = (v: unknown): v is CardLearningState =>
  v === State.New || v === State.Learning || v === State.Review || v === State.Relearning

/**
 * A stored state for a card that has actually been reviewed. A never-reviewed
 * state (for example one an undo wrote back) is treated like no state: the
 * card is new.
 */
export function parseReviewedState(value: unknown): StoredCardState | undefined {
  const s = parseStoredState(value)
  return s && s.reps > 0 ? s : undefined
}

/**
 * Checks a value read from the store (imports and sync only check that it is
 * JSON) and returns a clean copy, or undefined if it isn't a valid state.
 */
export function parseStoredState(value: unknown): StoredCardState | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const r = value as Record<string, unknown>
  if (
    r.v !== CARD_STATE_VERSION ||
    !isTimestamp(r.due) ||
    !isNonNegative(r.stability) ||
    !isNonNegative(r.difficulty) ||
    !isNonNegative(r.elapsedDays) ||
    !isNonNegative(r.scheduledDays) ||
    !isCount(r.learningSteps) ||
    !isCount(r.reps) ||
    !isCount(r.lapses) ||
    !isLearningState(r.state) ||
    !(r.lastReview === null || isTimestamp(r.lastReview)) ||
    !isTimestamp(r.firstReview)
  ) {
    return undefined
  }
  return {
    v: CARD_STATE_VERSION,
    due: r.due,
    stability: r.stability,
    difficulty: r.difficulty,
    elapsedDays: r.elapsedDays,
    scheduledDays: r.scheduledDays,
    learningSteps: r.learningSteps,
    reps: r.reps,
    lapses: r.lapses,
    state: r.state,
    lastReview: r.lastReview,
    firstReview: r.firstReview,
  }
}
