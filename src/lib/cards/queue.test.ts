import type { Deck } from '../content/assemble'
import { localDateKey } from '../localDate'
import type { CardProgress } from '../store/types'
import {
  buildCardCounts,
  buildDueQueue,
  DEFAULT_NEW_CARD_LIMIT,
  indexCardStates,
  newCardsStartedToday,
  normaliseNewCardLimit,
  type QueueInput,
} from './queue'
import { review } from './scheduler'
import type { StoredCardState } from './state'

const NOW = new Date(2026, 0, 15, 12).getTime()
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

function deck(name: string, n: number, objective = '1.1'): Deck {
  return {
    deck: name,
    title: name,
    cards: Array.from({ length: n }, (_, i) => ({
      id: `c-${name}-${String(i + 1).padStart(3, '0')}`,
      objective,
      front: `front ${i}`,
      back: `back ${i}`,
    })),
  }
}

/** A reviewed state due at `due`, first reviewed at `firstReview` (default long ago). */
function stateDue(due: number, firstReview = NOW - 30 * DAY): StoredCardState {
  const s = review(undefined, 'easy', firstReview)
  return { ...s, due, lastReview: firstReview }
}

const ids = (items: { card: { id: string } }[]) => items.map((i) => i.card.id)

function input(over: Partial<QueueInput>): QueueInput {
  return { decks: [], states: new Map(), now: NOW, ...over }
}

describe('queue ordering', () => {
  it('puts due cards first, most overdue first, then new cards', () => {
    const decks = [deck('a', 5)]
    const states = new Map([
      ['c-a-001', stateDue(NOW - HOUR)],
      ['c-a-002', stateDue(NOW - 3 * DAY)],
      ['c-a-003', stateDue(NOW + HOUR)], // not due yet
      ['c-a-004', stateDue(NOW)], // due exactly now
    ])
    const q = buildDueQueue(input({ decks, states }))
    expect(ids(q.due)).toEqual(['c-a-002', 'c-a-001', 'c-a-004'])
    expect(ids(q.new)).toEqual(['c-a-005'])
    expect(ids(q.items)).toEqual(['c-a-002', 'c-a-001', 'c-a-004', 'c-a-005'])
    expect(q.due[0].state).toEqual(states.get('c-a-002'))
    expect(q.new[0].state).toBeUndefined()
    expect(q.new[0].deck).toBe('a')
  })

  it('breaks ties in due time by card ID', () => {
    const decks = [deck('a', 3)]
    const states = new Map([
      ['c-a-003', stateDue(NOW - DAY)],
      ['c-a-001', stateDue(NOW - DAY)],
      ['c-a-002', stateDue(NOW - DAY)],
    ])
    expect(ids(buildDueQueue(input({ decks, states })).due)).toEqual([
      'c-a-001',
      'c-a-002',
      'c-a-003',
    ])
  })

  it('offers new cards in deck and content order', () => {
    const decks = [deck('a', 2), deck('b', 2)]
    expect(ids(buildDueQueue(input({ decks })).new)).toEqual([
      'c-a-001',
      'c-a-002',
      'c-b-001',
      'c-b-002',
    ])
  })

  it('ignores progress for cards no longer in the content', () => {
    const states = new Map([['c-gone-001', stateDue(NOW - DAY)]])
    const q = buildDueQueue(input({ decks: [deck('a', 1)], states }))
    expect(ids(q.items)).toEqual(['c-a-001'])
  })
})

describe('new-card limit', () => {
  it('defaults to 20 new cards a day', () => {
    expect(DEFAULT_NEW_CARD_LIMIT).toBe(20)
    expect(buildDueQueue(input({ decks: [deck('a', 30)] })).new).toHaveLength(20)
  })

  it('caps new cards at the given limit', () => {
    const q = buildDueQueue(input({ decks: [deck('a', 10)], newLimit: 3 }))
    expect(ids(q.new)).toEqual(['c-a-001', 'c-a-002', 'c-a-003'])
    expect(buildDueQueue(input({ decks: [deck('a', 10)], newLimit: 0 })).new).toEqual([])
  })

  it('subtracts cards first reviewed today, but not those from earlier days', () => {
    const decks = [deck('a', 10)]
    const states = new Map([
      ['c-a-001', stateDue(NOW + DAY, NOW - 2 * HOUR)], // started today
      ['c-a-002', stateDue(NOW + DAY, NOW - 2 * HOUR)], // started today
      ['c-a-003', stateDue(NOW + DAY, NOW - DAY)], // started yesterday
    ])
    expect(newCardsStartedToday(decks, states, NOW)).toBe(2)
    const q = buildDueQueue(input({ decks, states, newLimit: 5 }))
    expect(ids(q.new)).toEqual(['c-a-004', 'c-a-005', 'c-a-006'])
  })

  it('does not hold back due cards when the new limit is used up', () => {
    const decks = [deck('a', 4)]
    const states = new Map([
      ['c-a-001', stateDue(NOW - HOUR, NOW - 3 * HOUR)],
      ['c-a-002', stateDue(NOW - HOUR, NOW - 3 * HOUR)],
    ])
    const q = buildDueQueue(input({ decks, states, newLimit: 2 }))
    expect(ids(q.due)).toEqual(['c-a-001', 'c-a-002'])
    expect(q.new).toEqual([])
  })

  it('is shared across decks: a filter narrows the cards, not the limit', () => {
    const decks = [deck('a', 5), deck('b', 5)]
    const states = new Map([['c-a-001', stateDue(NOW + DAY, NOW - HOUR)]])
    const q = buildDueQueue(input({ decks, states, newLimit: 3, deck: 'b' }))
    expect(ids(q.new)).toEqual(['c-b-001', 'c-b-002'])
  })
})

describe('new-card limit edge cases', () => {
  it('does not let progress for cards removed from the content use up the limit', () => {
    const decks = [deck('a', 5)]
    const states = new Map([
      ['c-gone-001', stateDue(NOW + DAY, NOW - HOUR)],
      ['c-gone-002', stateDue(NOW + DAY, NOW - HOUR)],
    ])
    expect(newCardsStartedToday(decks, states, NOW)).toBe(0)
    expect(buildDueQueue(input({ decks, states, newLimit: 2 })).new).toHaveLength(2)
  })

  it.each([NaN, -1, 2.5, Infinity])('falls back to the default for a limit of %s', (limit) => {
    expect(normaliseNewCardLimit(limit)).toBe(DEFAULT_NEW_CARD_LIMIT)
    const q = buildDueQueue(input({ decks: [deck('a', 30)], newLimit: limit }))
    expect(q.new).toHaveLength(DEFAULT_NEW_CARD_LIMIT)
  })

  it('splits days at local midnight, not UTC midnight', () => {
    vi.stubEnv('TZ', 'America/New_York') // UTC-5 in January
    try {
      const lateYesterday = Date.UTC(2026, 0, 15, 4, 59) // 23:59 on Jan 14 in New York
      const earlyToday = Date.UTC(2026, 0, 15, 5, 1) // 00:01 on Jan 15 in New York
      const now = Date.UTC(2026, 0, 15, 17) // noon on Jan 15 in New York
      // Proves the zone took effect: both instants fall on Jan 15 in UTC.
      expect(localDateKey(lateYesterday)).toBe('2026-01-14')
      expect(localDateKey(earlyToday)).toBe('2026-01-15')

      const decks = [deck('a', 5)]
      const states = new Map([
        ['c-a-001', stateDue(now + DAY, lateYesterday)],
        ['c-a-002', stateDue(now + DAY, earlyToday)],
      ])
      expect(newCardsStartedToday(decks, states, now)).toBe(1)
      const q = buildDueQueue(input({ decks, states, now, newLimit: 2 }))
      expect(ids(q.new)).toEqual(['c-a-003'])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('filters', () => {
  const decks = [deck('a', 2, '1.1'), deck('b', 2, '2.4')]
  const states = new Map([
    ['c-a-001', stateDue(NOW - DAY)],
    ['c-b-001', stateDue(NOW - DAY)],
  ])

  it('filters by deck', () => {
    expect(ids(buildDueQueue(input({ decks, states, deck: 'a' })).items)).toEqual([
      'c-a-001',
      'c-a-002',
    ])
  })

  it('filters by objective', () => {
    expect(ids(buildDueQueue(input({ decks, states, objective: '2.4' })).items)).toEqual([
      'c-b-001',
      'c-b-002',
    ])
  })

  it('combines deck and objective', () => {
    expect(buildDueQueue(input({ decks, states, deck: 'a', objective: '2.4' })).items).toEqual([])
  })
})

describe('counts', () => {
  it('counts due now, new available and cards reviewed today', () => {
    const decks = [deck('a', 6)]
    const states = new Map([
      ['c-a-001', { ...stateDue(NOW - DAY), lastReview: NOW - 2 * DAY }],
      ['c-a-002', { ...stateDue(NOW + DAY, NOW - HOUR), lastReview: NOW - HOUR }],
      ['c-a-003', { ...stateDue(NOW + DAY), lastReview: NOW - HOUR }],
    ])
    expect(buildCardCounts(input({ decks, states, newLimit: 2 }))).toEqual({
      due: 1,
      newAvailable: 1, // limit 2, one already started today
      reviewedToday: 2,
    })
    expect(buildCardCounts(input({ decks, states, newLimit: 20 })).newAvailable).toBe(3)
  })

  it('applies the same filter as the queue', () => {
    const decks = [deck('a', 3), deck('b', 3)]
    const states = new Map([['c-b-001', stateDue(NOW - DAY)]])
    expect(buildCardCounts(input({ decks, states, deck: 'a' }))).toEqual({
      due: 0,
      newAvailable: 3,
      reviewedToday: 0,
    })
    expect(buildCardCounts(input({ decks, states, deck: 'b' }))).toEqual({
      due: 1,
      newAvailable: 2,
      reviewedToday: 0,
    })
  })

  it('matches the queue lengths', () => {
    const decks = [deck('a', 8)]
    const states = new Map([
      ['c-a-001', stateDue(NOW - DAY)],
      ['c-a-002', stateDue(NOW + DAY, NOW - HOUR)],
    ])
    const q = buildDueQueue(input({ decks, states, newLimit: 4 }))
    const c = buildCardCounts(input({ decks, states, newLimit: 4 }))
    expect(c.due).toBe(q.due.length)
    expect(c.newAvailable).toBe(q.new.length)
  })
})

describe('indexCardStates', () => {
  it('keeps valid states and drops malformed ones', () => {
    const good = stateDue(NOW)
    const rec = (id: string, fsrs: CardProgress['fsrs']): CardProgress => ({
      id,
      fsrs,
      updatedAt: NOW,
      deviceId: 'd',
    })
    const map = indexCardStates([rec('c-a-001', good), rec('c-a-002', { due: 'soon' })])
    expect([...map.keys()]).toEqual(['c-a-001'])
    expect(map.get('c-a-001')).toEqual(good)
  })

  it('treats a never-reviewed or null state as a new card', () => {
    const unreviewed = { ...stateDue(NOW - DAY, NOW - HOUR), reps: 0, state: 0 as const }
    const records: CardProgress[] = [
      { id: 'c-a-001', fsrs: unreviewed, updatedAt: NOW, deviceId: 'd' },
      { id: 'c-a-002', fsrs: null, updatedAt: NOW, deviceId: 'd' },
    ]
    const states = indexCardStates(records)
    expect(states.size).toBe(0)
    const q = buildDueQueue(input({ decks: [deck('a', 2)], states, newLimit: 2 }))
    expect(q.due).toEqual([])
    expect(ids(q.new)).toEqual(['c-a-001', 'c-a-002'])
  })
})
