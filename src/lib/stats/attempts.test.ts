import { history, makeBank } from '../quiz/testing'
import { buildStats, questionStats, type DomainRef } from './attempts'

const domains: DomainRef[] = [
  { id: '1', objectives: [{ id: '1.1' }, { id: '1.2' }] },
  { id: '2', objectives: [{ id: '2.1' }, { id: '2.2' }] },
]

describe('questionStats', () => {
  it('is all zero and null with no attempts', () => {
    expect(questionStats({ id: 'q-1.1-001', objective: '1.1' }, undefined)).toEqual({
      id: 'q-1.1-001',
      objective: '1.1',
      attempts: 0,
      correct: 0,
      accuracy: null,
      recentAccuracy: null,
      lastAttemptAt: null,
    })
  })

  it('counts every stored attempt but only the latest five for recent accuracy', () => {
    const s = questionStats({ id: 'q', objective: '1.1' }, history('q', 'xxxxx.....', 100).attempts)
    expect(s).toMatchObject({ attempts: 10, correct: 5, accuracy: 0.5, recentAccuracy: 1 })
    expect(s.lastAttemptAt).toBe(109)
  })
})

describe('buildStats', () => {
  // 1.1 has 4 questions, 1.2 has 2, 2.1 has 1, 2.2 has none.
  const questions = makeBank({ '1.1': 4, '1.2': 2, '2.1': 1 })

  it('lists every objective and domain with zeros when nothing is attempted', () => {
    const stats = buildStats({ questions, progress: [], domains })
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '1.2', '2.1', '2.2'])
    expect([...stats.byDomain.keys()]).toEqual(['1', '2'])
    expect(stats.byObjective.get('1.1')).toEqual({
      id: '1.1',
      domain: '1',
      questions: 4,
      seen: 0,
      coverage: 0,
      attempts: 0,
      correct: 0,
      accuracy: null,
      recentAccuracy: null,
      lastAttemptAt: null,
    })
    // An objective with no questions at all.
    expect(stats.byObjective.get('2.2')).toMatchObject({ questions: 0, seen: 0, coverage: 0 })
    expect(stats.byDomain.get('2')).toMatchObject({
      objectives: ['2.1', '2.2'],
      questions: 1,
      attempts: 0,
      accuracy: null,
    })
    expect(stats.overall).toMatchObject({ id: '', questions: 7, seen: 0, accuracy: null })
    expect(stats.byQuestion.size).toBe(7)
    expect(stats.byQuestion.get('q-1.1-001')?.attempts).toBe(0)
  })

  it('computes accuracy, recent accuracy and coverage per objective', () => {
    const stats = buildStats({
      questions,
      domains,
      progress: [
        history('q-1.1-001', 'xxxxx.....', 100), // 5/10 overall, 5/5 recent
        history('q-1.1-002', 'x', 200), // 0/1
        history('q-1.2-001', '..', 300), // 2/2
      ],
    })
    const o11 = stats.byObjective.get('1.1')!
    expect(o11).toMatchObject({ questions: 4, seen: 2, coverage: 0.5, attempts: 11, correct: 5 })
    expect(o11.accuracy).toBeCloseTo(5 / 11)
    // Recent: the latest 5 of q-001 (all right) pooled with q-002's one miss.
    expect(o11.recentAccuracy).toBeCloseTo(5 / 6)
    expect(o11.lastAttemptAt).toBe(200)

    expect(stats.byObjective.get('1.2')).toMatchObject({
      seen: 1,
      coverage: 0.5,
      accuracy: 1,
      recentAccuracy: 1,
    })
    expect(stats.byObjective.get('2.1')).toMatchObject({ seen: 0, accuracy: null })
  })

  it('rolls objectives up into domains and overall by pooling attempts', () => {
    const stats = buildStats({
      questions,
      domains,
      progress: [
        history('q-1.1-001', '.x', 100),
        history('q-1.2-001', '..', 200),
        history('q-2.1-001', 'xxx', 300),
      ],
    })
    expect(stats.byDomain.get('1')).toMatchObject({
      objectives: ['1.1', '1.2'],
      questions: 6,
      seen: 2,
      attempts: 4,
      correct: 3,
      accuracy: 0.75,
      recentAccuracy: 0.75,
      lastAttemptAt: 201,
    })
    expect(stats.byDomain.get('1')!.coverage).toBeCloseTo(2 / 6)
    expect(stats.byDomain.get('2')).toMatchObject({
      questions: 1,
      seen: 1,
      coverage: 1,
      accuracy: 0,
      recentAccuracy: 0,
    })
    expect(stats.overall).toMatchObject({
      questions: 7,
      seen: 3,
      attempts: 7,
      correct: 3,
      lastAttemptAt: 302,
    })
    expect(stats.overall.accuracy).toBeCloseTo(3 / 7)
  })

  it('ignores progress for questions that are not in the content', () => {
    const stats = buildStats({
      questions,
      domains,
      progress: [history('q-1.1-099', '...'), history('q-9.9-001', 'x')],
    })
    expect(stats.byQuestion.has('q-1.1-099')).toBe(false)
    expect(stats.byObjective.has('9.9')).toBe(false)
    expect(stats.byObjective.get('1.1')).toMatchObject({ attempts: 0, seen: 0 })
    expect(stats.overall.attempts).toBe(0)
  })

  it('falls back to the objectives in the questions when there is no objectives file', () => {
    const bank = makeBank({ '4.10': 1, '4.9': 1, '1.1': 1 })
    const stats = buildStats({ questions: bank, progress: [history('q-4.10-001', '.')] })
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '4.9', '4.10'])
    expect([...stats.byDomain.keys()]).toEqual(['1', '4'])
    expect(stats.byDomain.get('4')).toMatchObject({
      objectives: ['4.9', '4.10'],
      questions: 2,
      seen: 1,
      coverage: 0.5,
    })
  })

  it('appends objectives that have questions but are missing from the objectives file', () => {
    const bank = makeBank({ '1.1': 1, '3.1': 1 })
    const stats = buildStats({ questions: bank, progress: [], domains: domains.slice(0, 1) })
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '1.2', '3.1'])
    expect([...stats.byDomain.keys()]).toEqual(['1', '3'])
  })
})
