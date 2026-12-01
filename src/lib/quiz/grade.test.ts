import { grade } from './grade'
import { makeQuestion } from './testing'

describe('grade: single-select', () => {
  const q = makeQuestion('1.1', 1, { answers: [2] })

  it('is correct for the answer', () => {
    const r = grade(q, [2])
    expect(r).toMatchObject({ correct: true, score: 1, selected: [2], required: 1 })
    expect(r.outcomes).toEqual(['unselected', 'unselected', 'correct', 'unselected'])
  })

  it('is wrong for another option, marking the missed answer', () => {
    const r = grade(q, [0])
    expect(r).toMatchObject({ correct: false, score: 0 })
    expect(r.outcomes).toEqual(['wrong', 'unselected', 'missed', 'unselected'])
  })

  it('is wrong when more than one option is picked, even if one is the answer', () => {
    expect(grade(q, [2, 3]).correct).toBe(false)
  })
})

describe('grade: multi-select is all or nothing', () => {
  const q = makeQuestion('1.1', 1, {
    options: ['A', 'B', 'C', 'D', 'E'],
    explanations: ['a', 'b', 'c', 'd', 'e'],
    answers: [0, 3],
  })

  it('is correct only for the exact set, in any order', () => {
    expect(grade(q, [3, 0])).toMatchObject({
      correct: true,
      score: 1,
      selected: [0, 3],
      required: 2,
    })
  })

  it('gives no partial credit for a subset', () => {
    const r = grade(q, [0])
    expect(r).toMatchObject({ correct: false, score: 0 })
    expect(r.outcomes).toEqual(['correct', 'unselected', 'unselected', 'missed', 'unselected'])
  })

  it('gives no credit for a superset', () => {
    const r = grade(q, [0, 1, 3])
    expect(r).toMatchObject({ correct: false, score: 0 })
    expect(r.outcomes).toEqual(['correct', 'wrong', 'unselected', 'correct', 'unselected'])
  })

  it('gives no credit for selecting everything', () => {
    expect(grade(q, [0, 1, 2, 3, 4]).correct).toBe(false)
  })
})

describe('grade: input handling', () => {
  const q = makeQuestion('1.1', 1, { answers: [1] })

  it('treats an empty selection as wrong', () => {
    const r = grade(q, [])
    expect(r).toMatchObject({ correct: false, score: 0, selected: [] })
    expect(r.outcomes).toEqual(['unselected', 'missed', 'unselected', 'unselected'])
  })

  it('counts duplicates once and accepts any iterable', () => {
    expect(grade(q, [1, 1, 1])).toMatchObject({ correct: true, selected: [1] })
    expect(grade(q, new Set([1])).correct).toBe(true)
  })

  it.each([[[-1]], [[4]], [[1.5]], [[Number.NaN]]])('throws on invalid index %j', (sel) => {
    expect(() => grade(q, sel)).toThrow(RangeError)
  })
})
