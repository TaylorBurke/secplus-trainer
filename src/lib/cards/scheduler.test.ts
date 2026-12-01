import {
  CARD_GRADES,
  isDue,
  previewReview,
  retrievability,
  review,
  type CardGrade,
} from './scheduler'
import type { StoredCardState } from './state'

const T0 = new Date(2026, 0, 15, 12).getTime()
const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE

const NEW = 0
const LEARNING = 1
const REVIEW = 2
const RELEARNING = 3

/** Grades `Good` at each due time until the card reaches the Review state. */
function graduate(start = T0): StoredCardState {
  let s = review(undefined, 'good', start)
  for (let i = 0; s.state !== REVIEW; i++) {
    if (i > 10) throw new Error('card never graduated')
    s = review(s, 'good', s.due)
  }
  return s
}

describe('new card progression', () => {
  it('moves a new card into learning on Good, due again within the day', () => {
    const s = review(undefined, 'good', T0)
    expect(s.state).toBe(LEARNING)
    expect(s.reps).toBe(1)
    expect(s.lapses).toBe(0)
    expect(s.lastReview).toBe(T0)
    expect(s.firstReview).toBe(T0)
    expect(s.due).toBeGreaterThan(T0)
    expect(s.due).toBeLessThan(T0 + DAY)
  })

  it('graduates to review after the learning steps, scheduled days out', () => {
    const s = graduate()
    expect(s.state).toBe(REVIEW)
    expect(s.scheduledDays).toBeGreaterThanOrEqual(1)
    expect(s.due - s.lastReview!).toBeGreaterThanOrEqual(DAY)
    expect(s.firstReview).toBe(T0)
  })

  it('sends a new card straight to review on Easy', () => {
    const s = review(undefined, 'easy', T0)
    expect(s.state).toBe(REVIEW)
    expect(s.due).toBeGreaterThanOrEqual(T0 + DAY)
  })

  it('keeps a new card in learning on Again, due within minutes', () => {
    const s = review(undefined, 'again', T0)
    expect(s.state).toBe(LEARNING)
    expect(s.lapses).toBe(0)
    expect(s.due - T0).toBeLessThanOrEqual(10 * MINUTE)
  })

  it('orders intervals Again < Hard < Good < Easy', () => {
    const s = graduate()
    const at = s.due
    const due = CARD_GRADES.map((g) => review(s, g, at).due)
    expect([...due].sort((a, b) => a - b)).toEqual(due)
    expect(new Set(due).size).toBe(4)
  })

  it('grows the interval with each successful review', () => {
    let s = graduate()
    let prev = s.scheduledDays
    for (let i = 0; i < 4; i++) {
      s = review(s, 'good', s.due)
      expect(s.scheduledDays).toBeGreaterThan(prev)
      prev = s.scheduledDays
    }
  })
})

describe('lapse on Again', () => {
  it('counts a lapse and moves a review card to relearning, due soon', () => {
    const s = graduate()
    const at = s.due + DAY
    const next = review(s, 'again', at)
    expect(next.state).toBe(RELEARNING)
    expect(next.lapses).toBe(s.lapses + 1)
    expect(next.reps).toBe(s.reps + 1)
    expect(next.due - at).toBeLessThan(DAY)
    expect(next.stability).toBeLessThan(s.stability)
  })

  it('returns to review after relearning', () => {
    let s = review(graduate(), 'again', T0 + 30 * DAY)
    for (let i = 0; s.state !== REVIEW; i++) {
      if (i > 10) throw new Error('card never left relearning')
      s = review(s, 'good', s.due)
    }
    expect(s.lapses).toBe(1)
  })
})

describe('determinism and preview', () => {
  it('gives the same result for the same inputs', () => {
    const s = graduate()
    expect(review(s, 'good', s.due + DAY)).toEqual(review(s, 'good', s.due + DAY))
  })

  it('previews exactly what each grade does', () => {
    for (const prev of [undefined, graduate()]) {
      const at = prev ? prev.due + 3 * DAY : T0
      const preview = previewReview(prev, at)
      for (const g of CARD_GRADES) expect(preview[g]).toEqual(review(prev, g, at))
    }
  })

  it('rejects an unknown grade', () => {
    expect(() => review(undefined, 'perfect' as CardGrade, T0)).toThrow(RangeError)
  })
})

describe('isDue and retrievability', () => {
  it('is due from its due time on', () => {
    const s = review(undefined, 'good', T0)
    expect(isDue(s, s.due - 1)).toBe(false)
    expect(isDue(s, s.due)).toBe(true)
  })

  it('is 0 for an unreviewed card and falls over time', () => {
    expect(retrievability(undefined, T0)).toBe(0)
    const s = graduate()
    const soon = retrievability(s, s.lastReview!)
    const later = retrievability(s, s.due + 30 * DAY)
    expect(soon).toBeGreaterThan(0.9)
    expect(later).toBeLessThan(soon)
    expect(later).toBeGreaterThan(0)
  })

  it('treats a stored state with no reviews as new', () => {
    const s = review(undefined, 'good', T0)
    expect(retrievability({ ...s, reps: 0, state: NEW }, T0)).toBe(0)
  })
})
