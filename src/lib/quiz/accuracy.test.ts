import {
  RECENT_ATTEMPTS,
  indexProgress,
  objectiveAccuracy,
  recentAccuracy,
  recentAttempts,
} from './accuracy'
import { history, makeQuestion } from './testing'

describe('recentAccuracy', () => {
  it('is null with no attempts', () => {
    expect(recentAccuracy(undefined)).toBeNull()
    expect(recentAccuracy([])).toBeNull()
  })

  it('uses only the latest attempts', () => {
    expect(RECENT_ATTEMPTS).toBe(5)
    // Five old misses, then five correct: recent accuracy is perfect.
    expect(recentAccuracy(history('q', 'xxxxx.....').attempts)).toBe(1)
    expect(recentAccuracy(history('q', '.....xxxxx').attempts)).toBe(0)
    expect(recentAccuracy(history('q', 'x.').attempts)).toBe(0.5)
    expect(recentAccuracy(history('q', 'x...').attempts, 2)).toBe(1)
  })

  it('orders by time, not by array position', () => {
    const attempts = [
      { at: 50, correct: true },
      { at: 10, correct: false },
      { at: 40, correct: true },
    ]
    expect(recentAttempts(attempts, 2).map((a) => a.at)).toEqual([40, 50])
    expect(recentAccuracy(attempts, 2)).toBe(1)
    expect(recentAttempts(attempts, 0)).toEqual([])
  })
})

describe('objectiveAccuracy', () => {
  const questions = [makeQuestion('1.1', 1), makeQuestion('1.1', 2), makeQuestion('2.1', 1)]

  it('pools recent attempts across the objective and skips unattempted objectives', () => {
    const progress = indexProgress([
      history('q-1.1-001', '..'),
      history('q-1.1-002', 'xx'),
      history('q-9.9-001', 'x'), // not in the question list
    ])
    const acc = objectiveAccuracy(questions, progress)
    expect(acc.get('1.1')).toBe(0.5)
    expect(acc.has('2.1')).toBe(false)
    expect(acc.has('9.9')).toBe(false)
  })

  it('indexProgress keeps the last record for a repeated ID', () => {
    const index = indexProgress([history('a', 'x'), history('a', '.')])
    expect(recentAccuracy(index.get('a'))).toBe(1)
  })
})
