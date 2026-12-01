import { buildReadiness } from '../readiness'
import { buildStats } from '../stats'
import {
  arrangeRows,
  buildObjectiveRows,
  countBy,
  type DomainInfo,
  type DomainRow,
  type ObjectiveRow,
} from './view'

const domains: DomainInfo[] = [
  {
    id: '1',
    title: 'One',
    weight: 40,
    objectives: [
      { id: '1.1', title: 'A', topics: ['t1'] },
      { id: '1.2', title: 'B', topics: ['t2'] },
    ],
  },
  { id: '2', title: 'Two', weight: 60, objectives: [{ id: '2.1', title: 'C', topics: ['t3'] }] },
]
const questions = [
  { id: 'q1', objective: '1.1' },
  { id: 'q2', objective: '1.1' },
  { id: 'q3', objective: '1.2' },
  { id: 'q4', objective: '2.1' },
]
const pbqs = [{ id: 'p1', objective: '2.1' }]
const cards = [
  { id: 'c1', objective: '1.1' },
  { id: 'c2', objective: '1.1' },
]
const now = Date.UTC(2026, 0, 10)
const progress = [
  { id: 'q1', attempts: [{ at: now, correct: true }] },
  { id: 'q2', attempts: [{ at: now, correct: false }] },
  { id: 'q4', attempts: [{ at: now, correct: true }] },
]

const rows = buildObjectiveRows({
  domains,
  readiness: buildReadiness({
    domains,
    questions,
    questionProgress: progress,
    pbqs,
    cards,
    now,
  }),
  stats: buildStats({ questions, progress, domains }),
  cardCounts: countBy(cards),
  pbqCounts: countBy(pbqs),
})

describe('buildObjectiveRows', () => {
  it('joins stats, readiness and counts per objective', () => {
    const o = rows[0].objectives[0]
    expect(o).toMatchObject({
      id: '1.1',
      questionsTotal: 2,
      questionsSeen: 2,
      accuracy: 0.5,
      cards: 2,
      pbqs: 0,
      topics: ['t1'],
    })
    expect(rows[1].objectives[0]).toMatchObject({ pbqs: 1, cards: 0, accuracy: 1 })
    expect(rows[0].objectives[1]).toMatchObject({ questionsSeen: 0, accuracy: null, mastery: 0 })
    expect(rows[0].weight).toBe(40)
  })
})

const obj = (id: string, mastery: number, seen: number, total: number): ObjectiveRow => ({
  id,
  title: id,
  topics: [],
  mastery,
  confidence: 'low',
  questionsTotal: total,
  questionsSeen: seen,
  accuracy: null,
  cards: 0,
  pbqs: 0,
})
const dom = (id: string, mastery: number, objectives: ObjectiveRow[]): DomainRow => ({
  id,
  title: id,
  weight: 20,
  mastery,
  confidence: 'low',
  objectives,
})
const ids = (r: DomainRow[]) => r.flatMap((d) => [d.id, ...d.objectives.map((o) => o.id)])

describe('arrangeRows', () => {
  it('keeps exam order', () => {
    expect(ids(arrangeRows(rows, 'exam', 'all'))).toEqual(['1', '1.1', '1.2', '2', '2.1'])
  })

  it('sorts weakest first within domains, and domains by mastery', () => {
    const out = arrangeRows(rows, 'weakest', 'all')
    expect(out[0].objectives[0].id).toBe('1.2')
    const m = out.map((d) => d.mastery)
    expect(m).toEqual([...m].sort((a, b) => a - b))
  })

  it('orders weakest first fully: domains by mastery, objectives by mastery, ties by ID', () => {
    const data = [
      dom('1', 0.5, [obj('1.1', 0.9, 4, 4), obj('1.2', 0.2, 4, 4), obj('1.3', 0.2, 4, 4)]),
      dom('2', 0.1, [obj('2.1', 0.4, 4, 4), obj('2.2', 0.05, 4, 4)]),
      dom('3', 0.5, [obj('3.1', 0.3, 4, 4)]),
    ]
    expect(ids(arrangeRows(data, 'weakest', 'all'))).toEqual([
      '2',
      '2.2',
      '2.1',
      '1',
      '1.2',
      '1.3',
      '1.1',
      '3',
      '3.1',
    ])
  })

  it('sorts objectives with no questions after studied ones when weakest first', () => {
    const data = [dom('1', 0, [obj('1.1', 0, 0, 0), obj('1.2', 0.8, 3, 4), obj('1.3', 0, 0, 5)])]
    expect(ids(arrangeRows(data, 'weakest', 'all'))).toEqual(['1', '1.3', '1.2', '1.1'])
  })

  it('sorts least covered first, with domains by mean coverage', () => {
    const data = [
      dom('1', 0, [obj('1.1', 0, 4, 4), obj('1.2', 0, 2, 4)]), // mean 0.75
      dom('2', 0, [obj('2.1', 0, 1, 4), obj('2.2', 0, 0, 4)]), // mean 0.125
      dom('3', 0, [obj('3.1', 0, 2, 4)]), // 0.5
    ]
    expect(ids(arrangeRows(data, 'coverage', 'all'))).toEqual([
      '2',
      '2.2',
      '2.1',
      '3',
      '3.1',
      '1',
      '1.2',
      '1.1',
    ])
  })

  it('filters to unseen and drops empty domains', () => {
    expect(ids(arrangeRows(rows, 'exam', 'unseen'))).toEqual(['1', '1.2'])
  })

  it('unseen excludes objectives that have no questions at all', () => {
    const data = [dom('1', 0, [obj('1.1', 0, 0, 0), obj('1.2', 0, 0, 4), obj('1.3', 0.5, 2, 4)])]
    expect(ids(arrangeRows(data, 'exam', 'unseen'))).toEqual(['1', '1.2'])
  })

  it('below 60% excludes objectives at or above 60% and ones with no questions', () => {
    const data = [
      dom('1', 0, [
        obj('1.1', 0.59, 3, 4),
        obj('1.2', 0.6, 3, 4),
        obj('1.3', 0.95, 4, 4),
        obj('1.4', 0, 0, 0),
        obj('1.5', 0, 0, 4),
      ]),
      dom('2', 0.9, [obj('2.1', 0.9, 4, 4)]),
    ]
    expect(ids(arrangeRows(data, 'exam', 'below60'))).toEqual(['1', '1.1', '1.5'])
    expect(arrangeRows([], 'exam', 'below60')).toEqual([])
  })
})
