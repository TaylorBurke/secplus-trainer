import { content } from '../content/loader'
import { grade } from './grade'
import { arrangeOptions, isMultiSelect, presentQuestion } from './present'
import { createRng } from './random'
import { makeQuestion } from './testing'

describe('arrangeOptions', () => {
  const q = makeQuestion('1.1', 1, {
    options: ['alpha', 'bravo', 'charlie', 'delta'],
    explanations: ['ea', 'eb', 'ec', 'ed'],
    answers: [0, 2],
  })

  it('moves options, explanations and answers together', () => {
    const s = arrangeOptions(q, [2, 0, 3, 1])
    expect(s.options).toEqual(['charlie', 'alpha', 'delta', 'bravo'])
    expect(s.explanations).toEqual(['ec', 'ea', 'ed', 'eb'])
    expect(s.answers).toEqual([0, 1])
    expect(s.optionOrder).toEqual([2, 0, 3, 1])
    expect(s.id).toBe(q.id)
    expect(s.objective).toBe(q.objective)
  })

  it('leaves the original question unchanged', () => {
    arrangeOptions(q, [3, 2, 1, 0])
    expect(q.options).toEqual(['alpha', 'bravo', 'charlie', 'delta'])
    expect(q.answers).toEqual([0, 2])
  })

  it.each([[[0, 1, 2]], [[0, 0, 1, 2]], [[0, 1, 2, 4]], [[0, 1, 2, -1]]])(
    'rejects %j as not a permutation',
    (order) => {
      expect(() => arrangeOptions(q, order)).toThrow(RangeError)
    },
  )
})

describe('presentQuestion', () => {
  const q = makeQuestion('1.1', 1, {
    options: ['A', 'B', 'C', 'D', 'E', 'F'],
    explanations: ['a', 'b', 'c', 'd', 'e', 'f'],
    answers: [1],
  })

  it('is deterministic for a seed and varies between seeds', () => {
    expect(presentQuestion(q, createRng(5)).optionOrder).toEqual(
      presentQuestion(q, createRng(5)).optionOrder,
    )
    const orders = new Set(
      Array.from({ length: 20 }, (_, i) => presentQuestion(q, createRng(i)).optionOrder.join()),
    )
    expect(orders.size).toBeGreaterThan(1)
  })

  it('isMultiSelect follows the answer count', () => {
    expect(isMultiSelect(q)).toBe(false)
    expect(isMultiSelect({ answers: [0, 1] })).toBe(true)
  })
})

// Property check over the real bank: after shuffling, every option keeps its
// explanation, the correct texts are unchanged, and picking them scores.
describe('option shuffling over the content bank', () => {
  it('has questions to check', () => {
    expect(content.questions.length).toBeGreaterThan(0)
  })

  it('keeps answers and explanations aligned for every question and several seeds', () => {
    for (const seed of [1, 2, 3]) {
      const rng = createRng(seed)
      for (const q of content.questions) {
        const s = presentQuestion(q, rng)
        const pair = (opts: string[], exps: string[]) => new Map(opts.map((o, i) => [o, exps[i]]))
        expect(pair(s.options, s.explanations)).toEqual(pair(q.options, q.explanations))
        expect(s.answers.map((a) => s.options[a]).sort()).toEqual(
          q.answers.map((a) => q.options[a]).sort(),
        )
        expect(grade(s, s.answers).correct).toBe(true)
        expect(
          grade(
            s,
            s.optionOrder.map((_, i) => i).filter((i) => !s.answers.includes(i)),
          ).correct,
        ).toBe(false)
      }
    }
  })
})
