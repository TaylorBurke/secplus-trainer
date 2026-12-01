import { content } from '../content/loader'
import { indexProgress } from './accuracy'
import { createRng } from './random'
import { apportion, domainOf, rankWeak, selectQuestions, type QuizFilter } from './select'
import { EXAM_WEIGHTS, history, makeBank, makeQuestion } from './testing'

const asObject = (m: Map<string, number>) => Object.fromEntries(m)
const examBuckets = (available: Record<string, number> = {}) =>
  EXAM_WEIGHTS.map((d) => ({ ...d, available: available[d.id] ?? 1000 }))

function domainCounts(questions: { objective: string }[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const q of questions) {
    const d = domainOf(q.objective)
    out[d] = (out[d] ?? 0) + 1
  }
  return out
}

describe('apportion', () => {
  it.each([
    [10, { 1: 1, 2: 2, 3: 2, 4: 3, 5: 2 }],
    // 5.5 and 4.5 tie on remainder; the heavier domain 2 wins it.
    [25, { 1: 3, 2: 6, 3: 4, 4: 7, 5: 5 }],
    [50, { 1: 6, 2: 11, 3: 9, 4: 14, 5: 10 }],
    [100, { 1: 12, 2: 22, 3: 18, 4: 28, 5: 20 }],
  ])('splits %i questions by exam weight', (total, expected) => {
    expect(asObject(apportion(total, examBuckets()))).toEqual(
      Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v])),
    )
  })

  it('gives a short bucket everything it has and shares the rest by weight', () => {
    // Domain 1 has one question; the other 9 split 22:18:28:20.
    expect(asObject(apportion(10, examBuckets({ 1: 1 })))).toEqual({
      1: 1,
      2: 2,
      3: 2,
      4: 3,
      5: 2,
    })
    // Domain 4 is empty, so its share moves to the others.
    const alloc = apportion(10, examBuckets({ 4: 0 }))
    expect(alloc.get('4')).toBe(0)
    expect([...alloc.values()].reduce((a, b) => a + b)).toBe(10)
  })

  it('gives everything when the total exceeds what is available', () => {
    expect(asObject(apportion(50, examBuckets({ 1: 2, 2: 3, 3: 0, 4: 5, 5: 1 })))).toEqual({
      1: 2,
      2: 3,
      3: 0,
      4: 5,
      5: 1,
    })
  })

  it('uses weight-0 buckets only once weighted ones run out', () => {
    const buckets = [
      { id: 'a', weight: 1, available: 3 },
      { id: 'z', weight: 0, available: 10 },
    ]
    expect(asObject(apportion(2, buckets))).toEqual({ a: 2, z: 0 })
    expect(asObject(apportion(6, buckets))).toEqual({ a: 3, z: 3 })
  })

  it('handles zero and empty input', () => {
    expect(asObject(apportion(0, examBuckets()))).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })
    expect(apportion(10, []).size).toBe(0)
  })

  it('clamps a negative, fractional or non-finite total', () => {
    expect(asObject(apportion(-5, examBuckets()))).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })
    expect(asObject(apportion(Number.NaN, examBuckets()))).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })
    expect(asObject(apportion(Infinity, examBuckets()))).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 })
    // 10.9 is treated as 10.
    expect(asObject(apportion(10.9, examBuckets()))).toEqual({ 1: 1, 2: 2, 3: 2, 4: 3, 5: 2 })
  })

  it('clamps negative, fractional or non-finite availability', () => {
    const alloc = apportion(100, [
      { id: 'neg', weight: 1, available: -3 },
      { id: 'frac', weight: 1, available: 2.7 },
      { id: 'nan', weight: 1, available: Number.NaN },
      { id: 'inf', weight: 1, available: Infinity },
      { id: 'ok', weight: 1, available: 4 },
    ])
    expect(asObject(alloc)).toEqual({ neg: 0, frac: 2, nan: 0, inf: 0, ok: 4 })
  })

  it('treats negative or non-finite weights as 0 and survives huge ones', () => {
    const buckets = (weight: number) => [
      { id: 'bad', weight, available: 10 },
      { id: 'good', weight: 1, available: 10 },
    ]
    for (const weight of [-5, Number.NaN, Infinity, -Infinity]) {
      expect(asObject(apportion(4, buckets(weight)))).toEqual({ bad: 0, good: 4 })
    }
    const huge = apportion(10, [
      { id: 'a', weight: Number.MAX_VALUE, available: 10 },
      { id: 'b', weight: Number.MAX_VALUE, available: 10 },
    ])
    expect(asObject(huge)).toEqual({ a: 5, b: 5 })
  })

  it('throws on repeated bucket IDs', () => {
    const b = { id: 'x', weight: 1, available: 1 }
    expect(() => apportion(1, [b, b])).toThrow(RangeError)
  })

  it('always sums to min(total, available) without exceeding any bucket', () => {
    const rng = createRng(77)
    for (let run = 0; run < 500; run++) {
      // Include negative and fractional values, which must be clamped.
      const buckets = Array.from({ length: 1 + Math.floor(rng() * 6) }, (_, i) => ({
        id: String(i),
        weight: rng() * 40 - 10,
        available: rng() * 25 - 5,
      }))
      const total = rng() * 70 - 10
      const alloc = apportion(total, buckets)
      const usable = (n: number) => Math.max(0, Math.floor(n))
      const capacity = buckets.reduce((s, b) => s + usable(b.available), 0)
      const sum = [...alloc.values()].reduce((a, b) => a + b, 0)
      expect(sum).toBe(Math.min(usable(total), capacity))
      for (const b of buckets) {
        const n = alloc.get(b.id)!
        expect(Number.isInteger(n)).toBe(true)
        expect(n).toBeGreaterThanOrEqual(0)
        expect(n).toBeLessThanOrEqual(usable(b.available))
      }
    }
  })
})

describe('selectQuestions', () => {
  const bank = makeBank({
    '1.1': 20,
    '1.2': 20,
    '2.1': 30,
    '2.2': 30,
    '3.1': 40,
    '4.1': 50,
    '5.1': 40,
  })
  const select = (filter: QuizFilter, length: number, extra: object = {}) =>
    selectQuestions({
      questions: bank,
      filter,
      length,
      domains: EXAM_WEIGHTS,
      rng: createRng(1),
      ...extra,
    })

  it('rejects a length that is not a positive integer', () => {
    for (const length of [0, -1, 2.5, Number.NaN]) {
      expect(() => select({ kind: 'all' }, length)).toThrow(RangeError)
    }
  })

  describe('all', () => {
    it('samples in proportion to the exam domain weights', () => {
      const { questions, poolSize } = select({ kind: 'all' }, 50)
      expect(poolSize).toBe(bank.length)
      expect(questions).toHaveLength(50)
      expect(domainCounts(questions)).toEqual({ 1: 6, 2: 11, 3: 9, 4: 14, 5: 10 })
      expect(new Set(questions.map((q) => q.id)).size).toBe(50)
    })

    it.each([
      ['omitted', undefined],
      ['empty', []],
    ])('uses equal weights when domains are %s', (_, domains) => {
      const { questions } = select({ kind: 'all' }, 10, { domains })
      expect(domainCounts(questions)).toEqual({ 1: 2, 2: 2, 3: 2, 4: 2, 5: 2 })
    })

    it('throws when a pool domain has no weight, rather than never sampling it', () => {
      const domains = EXAM_WEIGHTS.filter((d) => d.id !== '3')
      expect(() => select({ kind: 'all' }, 10, { domains })).toThrow(/domain 3 has questions/)
      expect(() => select({ kind: 'unseen' }, 10, { domains })).toThrow(RangeError)
    })

    it('throws on a zero, negative or non-finite weight for a pool domain', () => {
      for (const weight of [0, -1, Number.NaN, Infinity]) {
        const domains = EXAM_WEIGHTS.map((d) => (d.id === '2' ? { ...d, weight } : d))
        expect(() => select({ kind: 'all' }, 10, { domains })).toThrow(RangeError)
      }
    })

    it('ignores weights for domains with nothing in the pool', () => {
      const domains = [...EXAM_WEIGHTS, { id: '9', weight: 50 }]
      const { questions } = select({ kind: 'all' }, 50, { domains })
      expect(questions).toHaveLength(50)
      expect(Object.keys(domainCounts(questions))).toEqual(['1', '2', '3', '4', '5'])
    })

    it('has a weight in objectives.json for every domain in the real bank', () => {
      const weighted = new Set(content.objectives?.domains.map((d) => d.id))
      const used = new Set(content.questions.map((q) => domainOf(q.objective)))
      expect(used.size).toBeGreaterThan(0)
      expect([...used].filter((d) => !weighted.has(d))).toEqual([])
    })

    it('samples every domain in a 10-question mixed session from the real content', () => {
      expect(content.objectives).not.toBeNull()
      const domains = content.objectives!.domains
      for (let seed = 0; seed < 25; seed++) {
        const { questions } = selectQuestions({
          questions: content.questions,
          filter: { kind: 'all' },
          length: 10,
          domains,
          rng: createRng(seed),
        })
        expect(questions).toHaveLength(10)
        expect(Object.keys(domainCounts(questions)).sort()).toEqual(domains.map((d) => d.id).sort())
      }
    })

    it('matches the weights on the real content bank', () => {
      expect(content.objectives).not.toBeNull()
      const { questions } = selectQuestions({
        questions: content.questions,
        filter: { kind: 'all' },
        length: 25,
        domains: content.objectives?.domains,
        rng: createRng(2),
      })
      expect(domainCounts(questions)).toEqual({ 1: 3, 2: 6, 3: 4, 4: 7, 5: 5 })
    })

    it('interleaves domains rather than grouping them', () => {
      const { questions } = select({ kind: 'all' }, 50)
      const domains = questions.map((q) => domainOf(q.objective))
      const runs = domains.filter((d, i) => i > 0 && d !== domains[i - 1]).length
      expect(runs).toBeGreaterThan(10)
    })
  })

  describe('domain and objective', () => {
    it('picks only the chosen domain', () => {
      const { questions, poolSize } = select({ kind: 'domain', domain: '2' }, 25)
      expect(poolSize).toBe(60)
      expect(questions).toHaveLength(25)
      expect(questions.every((q) => domainOf(q.objective) === '2')).toBe(true)
    })

    it('picks only the chosen objective, and all of it when the pool is short', () => {
      const { questions, poolSize } = select({ kind: 'objective', objective: '1.2' }, 25)
      expect(poolSize).toBe(20)
      expect(questions).toHaveLength(20)
      expect(questions.every((q) => q.objective === '1.2')).toBe(true)
    })

    it('does not confuse domain 1 with objective IDs that start with 1', () => {
      const qs = [makeQuestion('1.1', 1), makeQuestion('2.1', 1)]
      const { questions } = selectQuestions({
        questions: qs,
        filter: { kind: 'domain', domain: '1' },
        length: 10,
        rng: createRng(1),
      })
      expect(questions.map((q) => q.id)).toEqual(['q-1.1-001'])
    })

    it('returns an empty selection for an unknown domain or objective', () => {
      expect(select({ kind: 'domain', domain: '9' }, 10)).toEqual({ questions: [], poolSize: 0 })
      expect(select({ kind: 'objective', objective: '9.9' }, 10)).toEqual({
        questions: [],
        poolSize: 0,
      })
    })
  })

  describe('questions (retry missed)', () => {
    it('picks exactly the listed IDs, ignoring unknown and repeated ones', () => {
      const ids = ['q-2.1-003', 'q-4.1-010', 'q-9.9-001', 'q-2.1-003']
      const { questions, poolSize } = select({ kind: 'questions', ids }, 50)
      expect(poolSize).toBe(2)
      expect(questions.map((q) => q.id).sort()).toEqual(['q-2.1-003', 'q-4.1-010'])
    })
  })

  describe('unseen', () => {
    it('leaves out every attempted question', () => {
      const progress = bank.slice(0, 200).map((q) => history(q.id, '.'))
      const { questions, poolSize } = select({ kind: 'unseen' }, 50, { progress })
      expect(poolSize).toBe(bank.length - 200)
      const attempted = new Set(progress.map((p) => p.id))
      expect(questions.some((q) => attempted.has(q.id))).toBe(false)
      expect(questions).toHaveLength(30)
    })

    it('treats a record with no attempts as unseen', () => {
      const progress = [{ id: bank[0].id, attempts: [] }]
      const { poolSize } = select({ kind: 'unseen' }, 10, { progress })
      expect(poolSize).toBe(bank.length)
    })

    it('is empty when everything has been attempted', () => {
      const progress = bank.map((q) => history(q.id, 'x'))
      expect(select({ kind: 'unseen' }, 10, { progress })).toEqual({ questions: [], poolSize: 0 })
    })

    it('samples unseen questions by domain weight', () => {
      const { questions } = select({ kind: 'unseen' }, 50)
      expect(domainCounts(questions)).toEqual({ 1: 6, 2: 11, 3: 9, 4: 14, 5: 10 })
    })
  })

  describe('weak', () => {
    it('is empty with no history', () => {
      expect(select({ kind: 'weak' }, 10)).toEqual({ questions: [], poolSize: 0 })
    })

    it('leaves out unattempted questions and ones that are perfect in a perfect objective', () => {
      const progress = [
        history('q-1.1-001', '.....'), // perfect, objective 1.1 perfect too
        history('q-2.1-001', '....x'), // one recent miss
        history('q-2.1-002', '.....'), // perfect, but objective 2.1 has a miss
      ]
      const { questions, poolSize } = select({ kind: 'weak' }, 10, { progress })
      expect(poolSize).toBe(2)
      expect(questions.map((q) => q.id).sort()).toEqual(['q-2.1-001', 'q-2.1-002'])
    })

    it('ignores old misses outside the recent window', () => {
      const progress = [history('q-1.1-001', 'xxxxx.....')]
      expect(select({ kind: 'weak' }, 10, { progress }).poolSize).toBe(0)
    })

    it('prefers questions in low-accuracy objectives', () => {
      // Same question accuracy (50%) everywhere; objective 3.1 is weak overall.
      const progress = [
        history('q-1.1-001', 'x.'),
        history('q-1.1-002', '..'),
        history('q-1.1-003', '..'),
        history('q-3.1-001', 'x.'),
        history('q-3.1-002', 'xx'),
        history('q-3.1-003', 'xx'),
      ]
      const ranked = rankWeak(bank, indexProgress(progress), createRng(1))
      // Objective 3.1 is 1/6 recently, 1.1 is 5/6. Score = (own + objective) / 2.
      const expected = [1 / 12, 1 / 12, 1 / 3, 2 / 3, 11 / 12, 11 / 12]
      ranked.forEach((r, i) => expect(r.score).toBeCloseTo(expected[i]))
      expect(ranked.map((r) => r.question.objective)).toEqual([
        '3.1',
        '3.1',
        '3.1',
        '1.1',
        '1.1',
        '1.1',
      ])
      expect(ranked[2].question.id).toBe('q-3.1-001')
      expect(ranked[3].question.id).toBe('q-1.1-001')
      // q-3.1-001 and q-1.1-001 are both 50% on their own; the weaker objective
      // decides which makes a 3-question session, whatever the seed.
      for (let seed = 0; seed < 20; seed++) {
        const { questions } = select({ kind: 'weak' }, 3, { progress, rng: createRng(seed) })
        expect(questions.every((q) => q.objective === '3.1')).toBe(true)
      }
    })

    it('takes the weakest first when the pool is larger than the session', () => {
      const progress = [
        ...bank.slice(0, 30).map((q) => history(q.id, '....x')),
        ...bank.slice(100, 105).map((q) => history(q.id, 'xxxxx')),
      ]
      const { questions, poolSize } = select({ kind: 'weak' }, 5, { progress })
      expect(poolSize).toBe(35)
      expect(questions.map((q) => q.id).sort()).toEqual(
        bank
          .slice(100, 105)
          .map((q) => q.id)
          .sort(),
      )
    })

    it('breaks ties randomly but deterministically', () => {
      const progress = bank.slice(0, 40).map((q) => history(q.id, 'x'))
      const pick = (seed: number) =>
        select({ kind: 'weak' }, 10, { progress, rng: createRng(seed) }).questions.map((q) => q.id)
      expect(pick(4)).toEqual(pick(4))
      // Which 10 of the 40 tied questions get in depends on the seed.
      const sets = new Set([pick(1), pick(2), pick(3)].map((ids) => ids.sort().join()))
      expect(sets.size).toBeGreaterThan(1)
    })
  })

  describe('determinism', () => {
    it('gives the same selection for the same seed, whatever the input order', () => {
      const filters: QuizFilter[] = [
        { kind: 'all' },
        { kind: 'domain', domain: '4' },
        { kind: 'objective', objective: '2.2' },
        { kind: 'unseen' },
      ]
      for (const filter of filters) {
        const a = select(filter, 25, { rng: createRng(11) })
        const b = select(filter, 25, { rng: createRng(11), questions: bank.slice().reverse() })
        expect(b).toEqual(a)
      }
    })

    it('gives different selections for different seeds', () => {
      const ids = (seed: number) =>
        select({ kind: 'all' }, 25, { rng: createRng(seed) }).questions.map((q) => q.id)
      expect(ids(1)).not.toEqual(ids(2))
    })
  })
})
