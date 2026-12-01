import type { Deck } from '../content/assemble'
import { formatInterval, nextDueTime } from './interval'
import { review } from './scheduler'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('formatInterval', () => {
  it.each([
    [0, '<1m'],
    [-5, '<1m'],
    [NaN, '<1m'],
    [59_000, '<1m'],
    [MIN, '1m'],
    [10 * MIN, '10m'],
    [59 * MIN, '59m'],
    [59.6 * MIN, '1h'],
    [5 * HOUR, '5h'],
    [DAY, '1d'],
    [3 * DAY, '3d'],
    [29 * DAY, '29d'],
    [45 * DAY, '2mo'],
    [200 * DAY, '7mo'],
    [365 * DAY, '1y'],
    [29.6 * DAY, '1mo'],
    [344 * DAY, '11mo'],
    [345 * DAY, '11mo'],
    [364 * DAY, '11mo'],
    [364.9 * DAY, '1y'],
    [550 * DAY, '1.5y'],
  ])('formats %s ms as %s', (ms, label) => {
    expect(formatInterval(ms)).toBe(label)
  })
})

const deck = (id: string, cards: [string, string][]): Deck => ({
  deck: id,
  title: id,
  cards: cards.map(([cid, objective]) => ({
    id: cid,
    objective,
    front: 'f',
    back: 'b',
    topics: ['t'],
  })),
})

describe('nextDueTime', () => {
  const now = 1_700_000_000_000
  const decks = [
    deck('a', [
      ['c-a-001', '1.1'],
      ['c-a-002', '2.2'],
    ]),
    deck('b', [['c-b-001', '1.1']]),
  ]
  const s1 = review(undefined, 'good', now)
  const s2 = review(undefined, 'easy', now)
  const states = new Map([
    ['c-a-001', s1],
    ['c-a-002', s2],
  ])

  it('returns the earliest future due time', () => {
    expect(s1.due).toBeGreaterThan(now)
    expect(nextDueTime(decks, states, now)).toBe(Math.min(s1.due, s2.due))
  })

  it('ignores cards that are already due and unseen cards', () => {
    const overdue = new Map([['c-a-001', { ...s1, due: now - 1 }]])
    expect(nextDueTime(decks, overdue, now)).toBeUndefined()
    expect(nextDueTime(decks, new Map(), now)).toBeUndefined()
  })

  it('respects the deck and objective filters', () => {
    expect(nextDueTime(decks, states, now, { deck: 'b' })).toBeUndefined()
    expect(nextDueTime(decks, states, now, { objective: '2.2' })).toBe(s2.due)
  })
})
