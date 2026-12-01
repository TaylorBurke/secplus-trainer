import { addDays, daysUntil, parseDateKey } from './dates'
import { computeStreak } from './streak'
import { questionPool, questionTarget, weakestObjectives } from './targets'

const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime()

describe('dates', () => {
  it('parses and rejects date keys', () => {
    expect(parseDateKey('2026-02-28')).not.toBeNull()
    expect(parseDateKey('2026-02-30')).toBeNull()
    expect(parseDateKey('nope')).toBeNull()
  })
  it('adds days across month, year and leap boundaries', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
  it('counts calendar days to the exam, not 24-hour blocks', () => {
    expect(daysUntil('2026-12-25', at(2026, 12, 1, 23, 59))).toBe(24)
    expect(daysUntil('2026-12-25', at(2026, 12, 25, 0, 1))).toBe(0)
    expect(daysUntil('2026-12-25', at(2026, 12, 27))).toBe(-2)
    expect(daysUntil('garbage', at(2026, 12, 1))).toBeNull()
  })
  it('counts whole days across a month boundary', () => {
    expect(daysUntil('2026-04-01', at(2026, 3, 1))).toBe(31)
  })
})

describe('computeStreak', () => {
  const dates = (...d: string[]) => new Set(d)
  it('is 0 with no activity', () => {
    expect(computeStreak(dates(), at(2026, 12, 1))).toEqual({ days: 0, activeToday: false })
  })
  it('counts consecutive days ending today', () => {
    expect(computeStreak(dates('2026-12-01', '2026-11-30', '2026-11-29'), at(2026, 12, 1))).toEqual(
      { days: 3, activeToday: true },
    )
  })
  it('keeps a yesterday-ending streak alive until midnight, then it ends', () => {
    const set = dates('2026-11-30', '2026-11-29')
    expect(computeStreak(set, at(2026, 12, 1, 23, 59))).toEqual({ days: 2, activeToday: false })
    expect(computeStreak(set, at(2026, 12, 2, 0, 1))).toEqual({ days: 0, activeToday: false })
  })
  it('stops at a skipped day', () => {
    const set = dates('2026-12-01', '2026-11-30', '2026-11-28', '2026-11-27')
    expect(computeStreak(set, at(2026, 12, 1)).days).toBe(2)
  })
  it('crosses month and year boundaries just after midnight', () => {
    const set = dates('2027-01-01', '2026-12-31', '2026-12-30')
    expect(computeStreak(set, at(2027, 1, 1, 0, 5)).days).toBe(3)
  })
  it('ignores future-dated activity', () => {
    expect(computeStreak(dates('2026-12-05'), at(2026, 12, 1)).days).toBe(0)
  })
})

describe('questionPool / questionTarget', () => {
  it('counts unseen and last-wrong questions', () => {
    const progress = [
      {
        id: 'a',
        attempts: [
          { at: 1, correct: false },
          { at: 2, correct: true },
        ],
      },
      {
        id: 'b',
        attempts: [
          { at: 1, correct: true },
          { at: 2, correct: false },
        ],
      },
      { id: 'c', attempts: [] },
    ]
    expect(questionPool(['a', 'b', 'c', 'd'], progress)).toBe(3)
  })
  it('uses the latest attempt by time, whatever the order stored', () => {
    const progress = [
      {
        id: 'a',
        attempts: [
          { at: 5, correct: true },
          { at: 1, correct: false },
        ],
      },
    ]
    expect(questionPool(['a'], progress)).toBe(0)
  })
  it('spreads the pool over the days left, within floor and cap', () => {
    expect(questionTarget(300, 10)).toBe(30)
    expect(questionTarget(301, 10)).toBe(31)
    expect(questionTarget(20, 10)).toBe(10)
    expect(questionTarget(0, 10)).toBe(10)
    expect(questionTarget(900, 3)).toBe(50)
    expect(questionTarget(100, 0)).toBe(50)
    expect(questionTarget(100, -4)).toBe(50)
    expect(questionTarget(100, NaN)).toBe(50)
  })
})

describe('weakestObjectives', () => {
  const o = (id: string, mastery: number, total = 5) => ({
    id,
    mastery,
    questions: { total, seen: 0 },
  })
  it('orders by mastery, skips objectives without questions, ties by ID', () => {
    const got = weakestObjectives(
      [o('2.10', 0.1), o('2.2', 0.1), o('1.1', 0.9), o('3.1', 0, 0), o('4.1', 0.5)],
      3,
    )
    expect(got.map((g) => g.id)).toEqual(['2.2', '2.10', '4.1'])
  })
})
