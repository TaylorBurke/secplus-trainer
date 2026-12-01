import { createEmptyCard, fsrs, Rating, State, type Card as FsrsCard } from 'ts-fsrs'
import { isJsonValue } from '../store/validate'
import {
  parseReviewedState,
  parseStoredState,
  toFsrsCard,
  toStoredState,
  type StoredCardState,
} from './state'

const T0 = new Date(2026, 0, 15, 12).getTime()
const DAY = 24 * 60 * 60 * 1000

/** A few real ts-fsrs cards in different states. */
function sampleCards(): FsrsCard[] {
  const f = fsrs()
  const fresh = createEmptyCard(new Date(T0))
  const learning = f.next(fresh, new Date(T0), Rating.Good).card
  const review = f.next(learning, new Date(T0 + DAY), Rating.Good).card
  const relearning = f.next(review, new Date(T0 + 10 * DAY), Rating.Again).card
  return [fresh, learning, review, relearning]
}

describe('converter', () => {
  it('round-trips ts-fsrs cards through the stored form unchanged', () => {
    for (const card of sampleCards()) {
      const stored = toStoredState(card, T0)
      expect(toFsrsCard(stored)).toEqual(card)
    }
  })

  it('round-trips through JSON unchanged', () => {
    for (const card of sampleCards()) {
      const stored = toStoredState(card, T0)
      expect(isJsonValue(stored)).toBe(true)
      const copy = JSON.parse(JSON.stringify(stored)) as unknown
      expect(copy).toEqual(stored)
      expect(parseStoredState(copy)).toEqual(stored)
      expect(toFsrsCard(parseStoredState(copy)!)).toEqual(card)
    }
  })

  it('stores dates as epoch ms and a missing last review as null', () => {
    const [fresh, learning] = sampleCards()
    const s0 = toStoredState(fresh, T0)
    expect(s0.due).toBe(T0)
    expect(s0.lastReview).toBeNull()
    expect(s0.state).toBe(State.New)
    expect(toFsrsCard(s0).last_review).toBeUndefined()
    const s1 = toStoredState(learning, T0)
    expect(s1.lastReview).toBe(T0)
    expect(toFsrsCard(s1).last_review).toEqual(new Date(T0))
  })

  it('rejects an invalid date or first-review time', () => {
    const card = { ...createEmptyCard(new Date(T0)), due: new Date(NaN) }
    expect(() => toStoredState(card, T0)).toThrow(RangeError)
    expect(() => toStoredState(createEmptyCard(new Date(T0)), -1)).toThrow(RangeError)
  })
})

describe('parseStoredState', () => {
  const good: StoredCardState = toStoredState(sampleCards()[2], T0)

  it('drops unknown keys', () => {
    expect(parseStoredState({ ...good, extra: 1 })).toEqual(good)
  })

  it.each<[string, unknown]>([
    ['null', null],
    ['an array', []],
    ['a string', 'x'],
    ['a wrong version', { ...good, v: 2 }],
    ['an ISO date', { ...good, due: new Date(T0).toISOString() }],
    ['a Date object', { ...good, due: new Date(T0) }],
    ['a negative stability', { ...good, stability: -1 }],
    ['a fractional rep count', { ...good, reps: 1.5 }],
    ['an unknown learning state', { ...good, state: 4 }],
    ['a missing first review', { ...good, firstReview: undefined }],
    ['an undefined last review', { ...good, lastReview: undefined }],
  ])('rejects %s', (_, value) => {
    expect(parseStoredState(value)).toBeUndefined()
  })
})

describe('parseReviewedState', () => {
  it('accepts a reviewed state and treats a never-reviewed one as none', () => {
    const [fresh, learning] = sampleCards()
    expect(parseReviewedState(toStoredState(learning, T0))).toEqual(toStoredState(learning, T0))
    expect(parseReviewedState(toStoredState(fresh, T0))).toBeUndefined()
    expect(parseReviewedState(null)).toBeUndefined()
  })
})
