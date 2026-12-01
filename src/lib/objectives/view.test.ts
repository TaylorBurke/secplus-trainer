import { buildReadiness } from '../readiness'
import { buildStats } from '../stats'
import { arrangeRows, buildObjectiveRows, countBy, type DomainInfo } from './view'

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

describe('arrangeRows', () => {
  const ids = (r: ReturnType<typeof arrangeRows>) =>
    r.flatMap((d) => [d.id, ...d.objectives.map((o) => o.id)])

  it('keeps exam order', () => {
    expect(ids(arrangeRows(rows, 'exam', 'all'))).toEqual(['1', '1.1', '1.2', '2', '2.1'])
  })

  it('sorts weakest first within domains, and domains by mastery', () => {
    const out = arrangeRows(rows, 'weakest', 'all')
    expect(out[0].objectives[0].id).toBe('1.2')
    const m = out.map((d) => d.mastery)
    expect(m).toEqual([...m].sort((a, b) => a - b))
  })

  it('sorts least covered first', () => {
    expect(arrangeRows(rows, 'coverage', 'all')[0].objectives[0].id).toBe('1.2')
  })

  it('filters to unseen and drops empty domains', () => {
    expect(ids(arrangeRows(rows, 'exam', 'unseen'))).toEqual(['1', '1.2'])
  })

  it('filters below 60% mastery', () => {
    expect(ids(arrangeRows(rows, 'exam', 'below60'))).toEqual(['1', '1.1', '1.2', '2', '2.1'])
    expect(arrangeRows([], 'exam', 'below60')).toEqual([])
  })
})
