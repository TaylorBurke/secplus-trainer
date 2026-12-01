import { describe, expect, it } from 'vitest'
import {
  answerPositions,
  countBy,
  isBiased,
  jaccard,
  lengthBias,
  nearDuplicates,
  questionType,
  thinObjectives,
  tokens,
  topicCoverage,
} from './report'
import type { ObjectivesFile } from './schema'

const objectives: ObjectivesFile = {
  exam: 'X',
  version: '1',
  domains: [
    {
      id: '1',
      title: 'D1',
      weight: 100,
      objectives: [
        { id: '1.1', title: 'A', topics: ['Alpha', 'Beta'] },
        { id: '1.2', title: 'B', topics: ['Gamma'] },
      ],
    },
  ],
}

describe('countBy', () => {
  it('tallies and sorts keys numerically', () => {
    expect(Object.entries(countBy(['10', '2', '2'], (x) => x))).toEqual([
      ['2', 2],
      ['10', 1],
    ])
  })
})

describe('questionType', () => {
  it('is multi only for more than one answer', () => {
    expect(questionType({ answers: [1] })).toBe('single')
    expect(questionType({ answers: [0, 2] })).toBe('multi')
  })
})

describe('topicCoverage', () => {
  it('counts questions and cards per topic, ignoring case and spacing', () => {
    const rows = topicCoverage(
      objectives,
      [
        { objective: '1.1', topics: ['alpha', 'Beta'] },
        { objective: '1.1', topics: ['  ALPHA '] },
        { objective: '1.2' },
      ],
      [{ objective: '1.1', topics: ['Alpha'] }],
    )
    expect(rows).toEqual([
      { objective: '1.1', topic: 'Alpha', questions: 2, cards: 1 },
      { objective: '1.1', topic: 'Beta', questions: 1, cards: 0 },
      { objective: '1.2', topic: 'Gamma', questions: 0, cards: 0 },
    ])
  })

  it('does not credit a topic to another objective', () => {
    const rows = topicCoverage(objectives, [{ objective: '1.2', topics: ['Alpha'] }], [])
    expect(rows[0].questions).toBe(0)
  })
})

describe('thinObjectives', () => {
  it('flags objectives below the minimums, and only the short side', () => {
    const thin = thinObjectives(objectives, { '1.1': 8, '1.2': 7 }, { '1.1': 2, '1.2': 3 })
    expect(thin).toEqual([
      { objective: '1.1', questions: 8, cards: 2, short: ['cards'] },
      { objective: '1.2', questions: 7, cards: 3, short: ['questions'] },
    ])
  })

  it('treats missing counts as zero and honours custom minimums', () => {
    expect(thinObjectives(objectives, {}, {}, 1, 1).map((t) => t.objective)).toEqual(['1.1', '1.2'])
    expect(
      thinObjectives(objectives, { '1.1': 1, '1.2': 1 }, { '1.1': 1, '1.2': 1 }, 1, 1),
    ).toEqual([])
  })
})

describe('answerPositions', () => {
  it('counts key positions for single-answer questions only', () => {
    expect(
      answerPositions([{ answers: [0] }, { answers: [2] }, { answers: [2] }, { answers: [0, 1] }]),
    ).toEqual({
      '0': 1,
      '2': 2,
    })
  })
})

describe('lengthBias', () => {
  const q = (options: string[], answers: number[]) => ({ options, answers })

  it('counts a key only when strictly longest', () => {
    const b = lengthBias([
      q(['aa', 'bbbb', 'c'], [1]), // longest: yes
      q(['aaaa', 'bbbb', 'c'], [1]), // tie: no
      q(['aaaa', 'b', 'c'], [1]), // shorter: no
      q(['a', 'b', 'cccc'], [2]), // yes
    ])
    expect(b).toEqual({ singles: 4, keyLongest: 2, share: 0.5 })
  })

  it('ignores multi-select questions and handles an empty list', () => {
    expect(lengthBias([q(['a', 'bbb', 'ccc'], [1, 2])])).toEqual({
      singles: 0,
      keyLongest: 0,
      share: 0,
    })
  })

  it('measures trimmed length', () => {
    expect(lengthBias([q(['abc   ', 'abcd'], [1])]).keyLongest).toBe(1)
  })

  it('flags only above the threshold', () => {
    expect(isBiased({ singles: 20, keyLongest: 7, share: 0.35 })).toBe(false)
    expect(isBiased({ singles: 20, keyLongest: 8, share: 0.4 })).toBe(true)
  })
})

describe('similarity', () => {
  it('tokenises to lowercase alphanumeric sets', () => {
    expect([...tokens('Which TLS 1.3 port?')].sort()).toEqual(['1', '3', 'port', 'tls', 'which'])
  })

  it('keeps non-ASCII letters', () => {
    expect([...tokens('Sécurité 2FA')].sort()).toEqual(['2fa', 'sécurité'])
  })

  it('computes Jaccard', () => {
    expect(jaccard(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd']))).toBe(0.5)
    expect(jaccard(new Set(), new Set())).toBe(0)
    expect(jaccard(new Set(['a']), new Set(['b']))).toBe(0)
  })
})

describe('nearDuplicates', () => {
  const qs = [
    { id: 'q-1.1-001', stem: 'Which control detects an intruder on the network' },
    { id: 'q-1.1-002', stem: 'Which control detects an intruder on the network?' },
    { id: 'q-1.1-003', stem: 'Which control detects an intruder on a host' },
    { id: 'q-1.1-004', stem: 'Name the hashing algorithm with a 256 bit digest' },
  ]

  it('ranks pairs by similarity and counts those above the threshold', () => {
    const r = nearDuplicates(qs, 2)
    expect(r.top.map((p) => [p.a, p.b, p.similarity])).toEqual([
      ['q-1.1-001', 'q-1.1-002', 1],
      ['q-1.1-001', 'q-1.1-003', 0.6],
    ])
    expect(r.flagged).toBe(1) // 0.6 is not above the threshold
  })

  it('does not flag pairs at exactly the threshold', () => {
    const r = nearDuplicates(
      [
        { id: 'a', stem: 'one two three' },
        { id: 'b', stem: 'one two four' },
      ],
      5,
      0.5,
    )
    expect(r.top[0].similarity).toBe(0.5)
    expect(r.flagged).toBe(0)
  })

  it('handles fewer than two questions', () => {
    expect(nearDuplicates([qs[0]])).toEqual({ top: [], flagged: 0 })
  })
})
