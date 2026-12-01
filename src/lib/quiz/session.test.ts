import { createRng } from './random'
import {
  QuizStateError,
  buildSession,
  currentQuestion,
  currentResponse,
  finish,
  next,
  submit,
  summarize,
  type QuizSession,
} from './session'
import { EXAM_WEIGHTS, makeBank, makeQuestion } from './testing'

const bank = [
  ...makeBank({ '1.1': 2, '2.4': 2 }),
  makeQuestion('2.4', 9, {
    options: ['A', 'B', 'C', 'D', 'E'],
    explanations: ['a', 'b', 'c', 'd', 'e'],
    answers: [1, 4],
  }),
]

function build(seed: number | string = 1): QuizSession {
  return buildSession({ questions: bank, filter: { kind: 'all' }, length: 10, rng: seed })
}

/** Submit the right answer (or a wrong one) for the current question, then move on. */
function answer(s: QuizSession, right: boolean): QuizSession {
  const q = currentQuestion(s)!
  const wrong = q.options.findIndex((_, i) => !q.answers.includes(i))
  return next(submit(s, right ? q.answers : [wrong]))
}

describe('buildSession', () => {
  it('starts answering the first question with options shuffled', () => {
    const s = build()
    expect(s.phase).toBe('answering')
    expect(s.index).toBe(0)
    expect(s.poolSize).toBe(5)
    expect(s.questions).toHaveLength(5)
    expect(s.responses).toEqual([])
    expect(s.questions.some((q) => q.optionOrder.join() !== '0,1,2,3')).toBe(true)
    expect(currentQuestion(s)).toBe(s.questions[0])
  })

  it('is deterministic for a numeric seed, string seed or rng', () => {
    expect(build(7)).toEqual(build(7))
    expect(build('day-1')).toEqual(build('day-1'))
    const viaRng = buildSession({
      questions: bank,
      filter: { kind: 'all' },
      length: 10,
      rng: createRng(7),
    })
    expect(viaRng).toEqual(build(7))
  })

  it('defaults to Math.random', () => {
    const s = buildSession({ questions: bank, filter: { kind: 'all' }, length: 3 })
    expect(s.questions).toHaveLength(3)
  })

  it('passes domains and progress through to selection', () => {
    const s = buildSession({
      questions: bank,
      filter: { kind: 'unseen' },
      length: 10,
      domains: EXAM_WEIGHTS,
      progress: [{ id: 'q-1.1-001', attempts: [{ at: 1, correct: true }] }],
      rng: 1,
    })
    expect(s.poolSize).toBe(4)
    expect(s.questions.map((q) => q.id)).not.toContain('q-1.1-001')
  })

  it('starts an empty pool in summary with nothing to answer', () => {
    const s = buildSession({ questions: bank, filter: { kind: 'weak' }, length: 10, rng: 1 })
    expect(s).toMatchObject({ phase: 'summary', poolSize: 0, questions: [] })
    expect(currentQuestion(s)).toBeUndefined()
    expect(summarize(s)).toMatchObject({ questionCount: 0, answered: 0, percent: 0 })
    expect(() => submit(s, [0])).toThrow(QuizStateError)
  })
})

describe('transitions', () => {
  it('submit grades on display positions and reveals', () => {
    const s0 = build()
    const q = currentQuestion(s0)!
    const s1 = submit(s0, q.answers)
    expect(s1.phase).toBe('revealed')
    expect(currentQuestion(s1)).toBe(q)
    expect(currentResponse(s1)).toMatchObject({ questionId: q.id, result: { correct: true } })
    // The old state is untouched.
    expect(s0.phase).toBe('answering')
    expect(s0.responses).toEqual([])
    expect(currentResponse(s0)).toBeUndefined()
  })

  it('records the original question ID for the multi-select question', () => {
    let s = build(3)
    while (currentQuestion(s)!.id !== 'q-2.4-009') s = answer(s, true)
    const q = currentQuestion(s)!
    expect(q.answers).toHaveLength(2)
    const partial = submit(s, [q.answers[0]])
    expect(currentResponse(partial)).toMatchObject({
      questionId: 'q-2.4-009',
      result: { correct: false, score: 0, required: 2 },
    })
    expect(currentResponse(submit(s, q.answers))!.result.correct).toBe(true)
  })

  it('next goes to the following question, then to summary after the last', () => {
    let s = build()
    for (let i = 0; i < 4; i++) {
      s = answer(s, true)
      expect(s).toMatchObject({ phase: 'answering', index: i + 1 })
    }
    s = answer(s, true)
    expect(s.phase).toBe('summary')
    expect(s.responses).toHaveLength(5)
    expect(currentQuestion(s)).toBeUndefined()
  })

  it('rejects out-of-phase calls', () => {
    const s = build()
    expect(() => next(s)).toThrow(QuizStateError)
    const revealed = submit(s, [0])
    expect(() => submit(revealed, [0])).toThrow(QuizStateError)
    expect(() => submit(finish(s), [0])).toThrow(QuizStateError)
    expect(() => next(finish(s))).toThrow(QuizStateError)
  })

  it('rejects an empty selection instead of scoring it', () => {
    expect(() => submit(build(), [])).toThrow(QuizStateError)
  })

  it('rejects an out-of-range option index', () => {
    expect(() => submit(build(), [9])).toThrow(RangeError)
  })

  it('finish ends early from any phase and is idempotent', () => {
    const s = answer(build(), true)
    const done = finish(s)
    expect(done.phase).toBe('summary')
    expect(finish(done)).toBe(done)
    expect(finish(submit(s, [0])).phase).toBe('summary')
  })
})

describe('summarize', () => {
  it('scores the session with objective and domain breakdowns and missed IDs', () => {
    let s = build(5)
    const plan = [true, false, true, false, false]
    plan.forEach((right) => (s = answer(s, right)))
    const missed = s.questions.filter((_, i) => !plan[i]).map((q) => q.id)

    const summary = summarize(s)
    expect(summary).toMatchObject({ questionCount: 5, answered: 5, correct: 2, percent: 40 })
    expect(summary.missed).toEqual(missed)

    const expectTally = (objective: string) => {
      const idx = s.questions.flatMap((q, i) => (q.objective.startsWith(objective) ? [i] : []))
      return { correct: idx.filter((i) => plan[i]).length, total: idx.length }
    }
    expect(summary.byObjective).toEqual([
      { id: '1.1', ...expectTally('1.1') },
      { id: '2.4', ...expectTally('2.4') },
    ])
    expect(summary.byDomain).toEqual([
      { id: '1', ...expectTally('1.') },
      { id: '2', ...expectTally('2.') },
    ])
  })

  it('rounds the percentage half up (1 of 8 is 12.5%, shown as 13)', () => {
    const qs = makeBank({ '1.1': 8 })
    let s = buildSession({ questions: qs, filter: { kind: 'all' }, length: 8, rng: 1 })
    for (let i = 0; i < 8; i++) s = answer(s, i === 0)
    expect(summarize(s)).toMatchObject({ answered: 8, correct: 1, percent: 13 })
  })

  it('counts only answered questions when the session ends early', () => {
    let s = build()
    s = answer(s, true)
    s = answer(s, false)
    const summary = summarize(finish(s))
    expect(summary).toMatchObject({ questionCount: 5, answered: 2, correct: 1, percent: 50 })
  })

  it('counts a question that was submitted but not moved past', () => {
    const s = submit(build(), [0])
    expect(summarize(finish(s)).answered).toBe(1)
  })

  it('a retry-missed session can be built from the missed IDs', () => {
    let s = build(5)
    ;[true, false, true, false, false].forEach((right) => (s = answer(s, right)))
    const { missed } = summarize(s)
    const retry = buildSession({
      questions: bank,
      filter: { kind: 'questions', ids: missed },
      length: missed.length,
      rng: 6,
    })
    expect(retry.questions.map((q) => q.id).sort()).toEqual(missed.slice().sort())
  })

  it('sorts objectives numerically', () => {
    const qs = [makeQuestion('4.10', 1), makeQuestion('4.9', 1), makeQuestion('4.2', 1)]
    let s = buildSession({ questions: qs, filter: { kind: 'all' }, length: 3, rng: 1 })
    for (let i = 0; i < 3; i++) s = answer(s, true)
    expect(summarize(s).byObjective.map((t) => t.id)).toEqual(['4.2', '4.9', '4.10'])
  })
})
