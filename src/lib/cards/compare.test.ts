import type { Deck } from '../content/assemble'
import { countUnseen, sameCardState } from './compare'
import { review } from './scheduler'

describe('sameCardState', () => {
  const s = review(undefined, 'good', 1_700_000_000_000)

  it('ignores key order', () => {
    const reversed = Object.fromEntries(Object.entries(s).reverse())
    expect(JSON.stringify(reversed)).not.toBe(JSON.stringify(s))
    expect(sameCardState(reversed, s)).toBe(true)
  })

  it('tells different states apart', () => {
    expect(sameCardState({ ...s, reps: s.reps + 1 }, s)).toBe(false)
    expect(sameCardState({ ...s, due: s.due + 1 }, s)).toBe(false)
    expect(sameCardState(s, undefined)).toBe(false)
  })

  it('treats null, undefined and malformed values as the same new card', () => {
    expect(sameCardState(null, undefined)).toBe(true)
    expect(sameCardState({ junk: true }, null)).toBe(true)
  })
})

describe('countUnseen', () => {
  const card = (id: string, objective: string) => ({
    id,
    objective,
    front: 'f',
    back: 'b',
    topics: ['t'],
  })
  const decks: Deck[] = [
    { deck: 'a', title: 'A', cards: [card('c-a-001', '1.1'), card('c-a-002', '2.2')] },
    { deck: 'b', title: 'B', cards: [card('c-b-001', '1.1')] },
  ]
  const states = new Map([['c-a-001', review(undefined, 'good', 1_700_000_000_000)]])

  it('counts cards without state, honouring the filters', () => {
    expect(countUnseen(decks, states)).toBe(2)
    expect(countUnseen(decks, states, { deck: 'a' })).toBe(1)
    expect(countUnseen(decks, states, { objective: '1.1' })).toBe(1)
  })
})
