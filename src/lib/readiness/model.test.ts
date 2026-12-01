import readinessDoc from '../../../docs/readiness.md?raw'
import { review } from '../cards/scheduler'
import type { ProgressLike } from '../quiz/accuracy'
import type { PbqProgressLike } from '../stats/pbq'
import {
  bandHalfWidth,
  buildReadiness,
  confidenceFor,
  freshness,
  READINESS_PARAMS,
  resolveReadinessParams,
  type CardProgressLike,
  type ObjectiveItemRef,
  type ReadinessInput,
  type WeightedDomainRef,
} from './model'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 1, 12)

/** Two objectives per domain, SY0-701 weights. */
const DOMAINS: WeightedDomainRef[] = [
  { id: '1', weight: 12, objectives: [{ id: '1.1' }, { id: '1.2' }] },
  { id: '2', weight: 22, objectives: [{ id: '2.1' }, { id: '2.2' }] },
  { id: '3', weight: 18, objectives: [{ id: '3.1' }, { id: '3.2' }] },
  { id: '4', weight: 28, objectives: [{ id: '4.1' }, { id: '4.2' }] },
  { id: '5', weight: 20, objectives: [{ id: '5.1' }, { id: '5.2' }] },
]
const OBJECTIVES = DOMAINS.flatMap((d) => d.objectives.map((o) => o.id))

const items = (prefix: string, perObjective: number, objectives = OBJECTIVES) =>
  objectives.flatMap((o) =>
    Array.from({ length: perObjective }, (_, i) => ({ id: `${prefix}-${o}-${i}`, objective: o })),
  )

const QUESTIONS = items('q', 4)
const CARDS = items('c', 2)

/** Question progress from a string of results, oldest first ('.' right, 'x' wrong), `ageDays` old. */
const answered = (id: string, results: string, ageDays = 0): ProgressLike => ({
  id,
  attempts: [...results].map((c, i) => ({
    at: NOW - ageDays * DAY - (results.length - i) * 1000,
    correct: c === '.',
  })),
})

/** Every question in `qs` answered with `results`. */
const answerAll = (qs: readonly ObjectiveItemRef[], results: string, ageDays = 0) =>
  qs.map((q) => answered(q.id, results, ageDays))

/** Each card reviewed `good` at `at`. */
const reviewedCards = (cs: readonly ObjectiveItemRef[], at = NOW): CardProgressLike[] =>
  cs.map((c) => ({ id: c.id, fsrs: review(undefined, 'good', at) }))

const build = (over: Partial<ReadinessInput> = {}) =>
  buildReadiness({
    domains: DOMAINS,
    questions: QUESTIONS,
    questionProgress: [],
    cards: CARDS,
    cardProgress: [],
    now: NOW,
    ...over,
  })

const inObjective = (o: string, list: readonly ObjectiveItemRef[]) =>
  list.filter((i) => i.objective === o)

describe('freshness', () => {
  it('is 1 within the grace period and halves every half-life after it', () => {
    const p = READINESS_PARAMS
    expect(freshness(0)).toBe(1)
    expect(freshness(p.graceDays * DAY)).toBe(1)
    expect(freshness((p.graceDays + p.halfLifeDays) * DAY)).toBeCloseTo(0.5)
    expect(freshness((p.graceDays + 2 * p.halfLifeDays) * DAY)).toBeCloseTo(0.25)
  })

  it('treats a future time (clock skew between devices) as fresh', () => {
    expect(freshness(-5 * DAY)).toBe(1)
  })
})

describe('band and confidence helpers', () => {
  it('narrows the band as evidence grows and caps it at 1', () => {
    expect(bandHalfWidth(0)).toBeLessThanOrEqual(1)
    expect(bandHalfWidth(5)).toBeLessThan(bandHalfWidth(0))
    expect(bandHalfWidth(50)).toBeLessThan(bandHalfWidth(5))
    expect(bandHalfWidth(0, { ...READINESS_PARAMS, bandZ: 10 })).toBe(1)
  })

  it('labels confidence by evidence thresholds', () => {
    expect(confidenceFor(0)).toBe('low')
    expect(confidenceFor(READINESS_PARAMS.mediumEvidence)).toBe('medium')
    expect(confidenceFor(READINESS_PARAMS.highEvidence)).toBe('high')
  })
})

describe('buildReadiness', () => {
  it('gives 0 with low confidence and a wide band when there is no data', () => {
    const r = build()
    expect(r.overall.mastery).toBe(0)
    expect(r.overall.confidence).toBe('low')
    expect(r.overall.evidence).toBe(0)
    expect(r.overall.band.low).toBe(0)
    expect(r.overall.band.high).toBeGreaterThan(0.5)
    for (const o of r.byObjective.values()) {
      expect(o).toMatchObject({ mastery: 0, confidence: 'low', lastPracticeAt: null })
      expect(o.practice.accuracy).toBeNull()
      expect(o.cards).toEqual({ total: 2, reviewed: 0, retrievability: 0, retention: 0 })
    }
    expect([...r.byObjective.keys()]).toEqual(OBJECTIVES)
    expect([...r.byDomain.keys()]).toEqual(['1', '2', '3', '4', '5'])
  })

  it('gives ~100 with high confidence when everything is right, covered and fresh', () => {
    const r = build({
      questionProgress: answerAll(QUESTIONS, '.....'),
      cardProgress: reviewedCards(CARDS),
    })
    expect(r.overall.mastery).toBeCloseTo(1, 5)
    expect(r.overall.band.high).toBe(1)
    expect(r.overall.band.low).toBeLessThan(1)
    for (const o of r.byObjective.values()) {
      expect(o.mastery).toBeCloseTo(1, 5)
      expect(o.practice).toMatchObject({ accuracy: 1, coverage: 1, coverageFactor: 1, score: 1 })
      expect(o.confidence).toBe('high')
    }
    expect(r.overall.confidence).toBe('high')
  })

  it('reaches ~100 from quizzes alone when the content has no PBQs or cards', () => {
    const r = build({ cards: [], questionProgress: answerAll(QUESTIONS, '...') })
    expect(r.overall.mastery).toBeCloseTo(1, 5)
    const o = r.byObjective.get('1.1')!
    expect(o.cards).toEqual({ total: 0, reviewed: 0, retrievability: null, retention: null })
  })

  it('gives full card credit at the FSRS target retention, not only right after a review', () => {
    // Cards reviewed long enough ago that retrievability has drifted to ~0.9.
    const cardProgress = CARDS.map((c) => {
      const s = review(undefined, 'good', NOW - 40 * DAY)
      return { id: c.id, fsrs: review(s, 'good', NOW - 10 * DAY) }
    })
    const r = build({ cardProgress })
    const o = r.byObjective.get('1.1')!
    expect(o.cards.retrievability!).toBeLessThan(1)
    expect(o.cards.retention!).toBeLessThanOrEqual(1)
    expect(o.cards.retention!).toBeCloseTo(
      Math.min(1, o.cards.retrievability! / READINESS_PARAMS.cardTargetRetention),
    )
  })

  it('caps what cards alone can contribute at cardWeight', () => {
    const r = build({ cardProgress: reviewedCards(CARDS) })
    for (const o of r.byObjective.values()) {
      expect(o.cards.retention).toBe(1)
      expect(o.mastery).toBeCloseTo(READINESS_PARAMS.cardWeight)
      // Cards are not attempts: they add no evidence.
      expect(o.confidence).toBe('low')
    }
    expect(r.overall.mastery).toBeCloseTo(READINESS_PARAMS.cardWeight)
  })

  it('does not renormalise over studied domains: one perfect domain gives its exam share', () => {
    const d1 = QUESTIONS.filter((q) => q.objective.startsWith('1.'))
    const c1 = CARDS.filter((c) => c.objective.startsWith('1.'))
    const r = build({ questionProgress: answerAll(d1, '.....'), cardProgress: reviewedCards(c1) })
    expect(r.byDomain.get('1')!.mastery).toBeCloseTo(1, 5)
    expect(r.byDomain.get('2')!.mastery).toBe(0)
    expect(r.overall.mastery).toBeCloseTo(0.12, 5)
    expect(r.overall.confidence).toBe('low')
    expect(r.byDomain.get('1')!.confidence).toBe('high')
  })

  it('applies exam weights to the domains', () => {
    const r = build({
      cards: [],
      questionProgress: [
        ...answerAll(
          QUESTIONS.filter((q) => q.objective.startsWith('4.')),
          '...',
        ),
        ...answerAll(
          QUESTIONS.filter((q) => q.objective.startsWith('2.')),
          'xxx',
        ),
      ],
    })
    expect(r.byDomain.get('4')).toMatchObject({ weight: 28, share: 0.28, mastery: 1 })
    expect(r.byDomain.get('2')).toMatchObject({ weight: 22, share: 0.22, mastery: 0 })
    expect(r.overall.mastery).toBeCloseTo(0.28, 5)
  })

  it('normalises weights that do not add up to 100', () => {
    const domains = DOMAINS.map((d) => ({ ...d, weight: d.id === '1' ? 3 : 1 }))
    const d1 = QUESTIONS.filter((q) => q.objective.startsWith('1.'))
    const r = build({ domains, cards: [], questionProgress: answerAll(d1, '.') })
    expect(r.byDomain.get('1')!.share).toBeCloseTo(3 / 7)
    expect(r.overall.mastery).toBeCloseTo(3 / 7, 5)
  })

  it('treats negative or non-finite domain weights as 0', () => {
    const domains = DOMAINS.map((d) => ({
      ...d,
      weight: d.id === '1' ? 1 : d.id === '2' ? NaN : d.id === '3' ? Infinity : -5,
    }))
    const d1 = QUESTIONS.filter((q) => q.objective.startsWith('1.'))
    const r = build({ domains, cards: [], questionProgress: answerAll(d1, '.') })
    expect(r.byDomain.get('1')).toMatchObject({ weight: 1, share: 1 })
    for (const id of ['2', '3', '4', '5']) {
      expect(r.byDomain.get(id)).toMatchObject({ weight: 0, share: 0 })
    }
    expect(r.overall.mastery).toBeCloseTo(1)
    expect(Number.isFinite(r.overall.band.low)).toBe(true)
  })

  it('gives 0 overall when no domain has a usable weight', () => {
    const domains = DOMAINS.map((d) => ({ ...d, weight: NaN }))
    const r = build({ domains, cards: [], questionProgress: answerAll(QUESTIONS, '.') })
    expect(r.overall).toMatchObject({ mastery: 0, confidence: 'low' })
  })

  it('makes a domain the plain mean of its objectives', () => {
    const r = build({ cards: [], questionProgress: answerAll(inObjective('3.1', QUESTIONS), '.') })
    expect(r.byObjective.get('3.1')!.mastery).toBeCloseTo(1)
    expect(r.byObjective.get('3.2')!.mastery).toBe(0)
    expect(r.byDomain.get('3')!.mastery).toBeCloseTo(0.5)
  })

  it('weighs old mistakes less than recent ones', () => {
    const qs = inObjective('1.1', QUESTIONS)
    const improving = build({ cards: [], questionProgress: qs.map((q) => answered(q.id, 'x.')) })
    const slipping = build({ cards: [], questionProgress: qs.map((q) => answered(q.id, '.x')) })
    const a = improving.byObjective.get('1.1')!.practice.accuracy!
    const b = slipping.byObjective.get('1.1')!.practice.accuracy!
    expect(a).toBeGreaterThan(0.5)
    expect(b).toBeLessThan(0.5)
    expect(a + b).toBeCloseTo(1)
  })

  it('weighs an old mistake on one question less than a recent right answer on another', () => {
    const [q1, q2] = inObjective('1.1', QUESTIONS)
    const r = build({
      cards: [],
      questionProgress: [answered(q1.id, 'x', 90), answered(q2.id, '.', 0)],
    })
    expect(r.byObjective.get('1.1')!.practice.accuracy!).toBeGreaterThan(0.75)
  })

  it('decays stale data: lower mastery, less evidence and lower confidence', () => {
    const progress = (age: number) => answerAll(QUESTIONS, '.....', age)
    const fresh = build({ cards: [], questionProgress: progress(0) })
    const month = build({ cards: [], questionProgress: progress(40) })
    const stale = build({ cards: [], questionProgress: progress(150) })

    expect(fresh.overall.mastery).toBeCloseTo(1, 5)
    // Accuracy is unchanged when everything is equally old...
    expect(stale.byObjective.get('1.1')!.practice.accuracy).toBe(1)
    // ...but coverage, and so mastery, fades.
    expect(month.overall.mastery).toBeLessThan(fresh.overall.mastery)
    expect(stale.overall.mastery).toBeLessThan(month.overall.mastery)
    expect(stale.overall.mastery).toBeLessThan(0.2)
    expect(stale.overall.evidence).toBeLessThan(fresh.overall.evidence)
    expect(fresh.overall.confidence).toBe('high')
    expect(stale.overall.confidence).toBe('low')
    const width = (r: typeof fresh) => r.overall.band.high - r.overall.band.low
    expect(width(stale)).toBeGreaterThan(width(fresh))
  })

  it('keeps full credit within the grace period', () => {
    const r = build({ cards: [], questionProgress: answerAll(QUESTIONS, '..', 6) })
    expect(r.overall.mastery).toBeCloseTo(1, 5)
  })

  it('counts only the latest recentAttempts of each question', () => {
    const q = inObjective('1.1', QUESTIONS)[0]
    // 15 old misses, then 5 right: the store's cap of 20, the misses fall outside the window.
    const r = build({ cards: [], questionProgress: [answered(q.id, 'x'.repeat(15) + '.....')] })
    const o = r.byObjective.get('1.1')!
    expect(o.practice.accuracy).toBe(1)
    expect(o.evidence).toBe(READINESS_PARAMS.recentAttempts)
  })

  it('does not let one drilled question stand in for the whole objective', () => {
    const q = inObjective('1.1', QUESTIONS)[0]
    const r = build({ cards: [], questionProgress: [answered(q.id, '.'.repeat(20))] })
    const o = r.byObjective.get('1.1')!
    expect(o.questions).toEqual({ total: 4, seen: 1 })
    expect(o.practice.coverage).toBeCloseTo(0.25)
    expect(o.practice.coverageFactor).toBeCloseTo(0.25 / READINESS_PARAMS.coverageTarget)
    expect(o.mastery).toBeLessThan(0.5)
    expect(o.confidence).toBe('medium')
  })

  it('gives full coverage credit at coverageTarget, not only at 100%', () => {
    const qs = items('q', 10, ['1.1'])
    const seen = qs.slice(0, Math.ceil(10 * READINESS_PARAMS.coverageTarget))
    const r = build({ questions: qs, cards: [], questionProgress: answerAll(seen, '.') })
    expect(r.byObjective.get('1.1')!.practice.coverageFactor).toBe(1)
    expect(r.byObjective.get('1.1')!.mastery).toBeCloseTo(1)
  })

  it('handles attempts in any order and attempts dated in the future', () => {
    const q = inObjective('1.1', QUESTIONS)[0]
    const shuffled: ProgressLike = {
      id: q.id,
      attempts: [
        { at: NOW + 5 * DAY, correct: true },
        { at: NOW - 10 * DAY, correct: false },
      ],
    }
    const r = build({ cards: [], questionProgress: [shuffled] })
    const o = r.byObjective.get('1.1')!
    expect(o.practice.accuracy).toBeCloseTo(
      1 / (1 + READINESS_PARAMS.recencyRatio * freshness(10 * DAY)),
    )
    expect(o.lastPracticeAt).toBe(NOW + 5 * DAY)
    expect(Number.isFinite(o.mastery)).toBe(true)
  })

  it('pools PBQ results with questions, a PBQ counting pbqWeight times', () => {
    const qs = items('q', 1, ['1.1'])
    const pbqs = [{ id: 'pbq-match-001', objective: '1.1' }]
    const pbqProgress: PbqProgressLike[] = [
      { id: 'pbq-match-001', attempts: [{ at: NOW, earned: 1, possible: 4 }] },
    ]
    const r = build({
      questions: qs,
      pbqs,
      pbqProgress,
      cards: [],
      questionProgress: [answered(qs[0].id, '.')],
    })
    const o = r.byObjective.get('1.1')!
    const w = READINESS_PARAMS.pbqWeight
    expect(o.practice.accuracy).toBeCloseTo((1 + w * 0.25) / (1 + w))
    expect(o.evidence).toBeCloseTo(1 + w)
    expect(o.pbqs).toEqual({ total: 1, attempted: 1 })
    expect(o.practice.coverage).toBe(1)
  })

  it('skips PBQ attempts that cannot be scored and clamps over-full scores', () => {
    const pbqs = [
      { id: 'p1', objective: '1.1' },
      { id: 'p2', objective: '1.1' },
      { id: 'p3', objective: '1.1' },
    ]
    const r = build({
      questions: [],
      cards: [],
      pbqs,
      pbqProgress: [
        {
          id: 'p1',
          attempts: [
            { at: NOW, earned: 0, possible: 0 },
            { at: NOW, earned: 1, possible: -2 },
            { at: NOW, earned: NaN, possible: 2 },
            { at: NOW, earned: 1, possible: Infinity },
          ],
        },
        { id: 'p2', attempts: [{ at: NOW, earned: 9, possible: 3 }] },
        { id: 'p3', attempts: [{ at: NOW, earned: 0, possible: 3 }] },
      ],
    })
    const o = r.byObjective.get('1.1')!
    expect(o.practice.accuracy).toBeCloseTo(0.5)
    // p1 has no usable attempt, so it counts as not attempted.
    expect(o.pbqs).toEqual({ total: 3, attempted: 2 })
    expect(o.evidence).toBeCloseTo(2 * READINESS_PARAMS.pbqWeight)
  })

  it('skips attempts without a finite time, so one bad record never makes readiness NaN', () => {
    const [q1, q2] = inObjective('1.1', QUESTIONS)
    const bad: ProgressLike = {
      id: q1.id,
      attempts: [
        { at: NaN, correct: true },
        { at: Infinity, correct: false },
        { at: NOW - 1000, correct: true },
        { at: -Infinity, correct: false },
      ],
    }
    const allBad: ProgressLike = { id: q2.id, attempts: [{ at: NaN, correct: false }] }
    const badPbq: PbqProgressLike = {
      id: 'p1',
      attempts: [
        { at: NaN, earned: 1, possible: 1 },
        { at: NOW, earned: 1, possible: 1 },
      ],
    }
    const r = build({
      questionProgress: [bad, allBad],
      pbqs: [{ id: 'p1', objective: '1.1' }],
      pbqProgress: [badPbq],
    })
    const o = r.byObjective.get('1.1')!
    expect(o.practice.accuracy).toBe(1)
    expect(o.questions).toEqual({ total: 4, seen: 1 })
    expect(o.lastPracticeAt).toBe(NOW)
    const figures = [r.overall, ...r.byDomain.values(), ...r.byObjective.values()]
    for (const f of figures) {
      for (const v of [f.mastery, f.evidence, f.band.low, f.band.high]) {
        expect(Number.isFinite(v)).toBe(true)
      }
    }
  })

  it('rejects a non-finite now', () => {
    expect(() => build({ now: NaN })).toThrow(RangeError)
  })

  it('gives a card reviewed in the future (clock skew) full retrievability', () => {
    const cardProgress = reviewedCards(inObjective('1.1', CARDS), NOW + 2 * DAY)
    const r = build({ cardProgress })
    const o = r.byObjective.get('1.1')!
    expect(o.cards).toMatchObject({ reviewed: 2, retrievability: 1, retention: 1 })
    expect(o.mastery).toBeCloseTo(READINESS_PARAMS.cardWeight)
  })

  it('tops out at 1 - cardWeight from perfect quizzes when cards exist but are never reviewed', () => {
    const r = build({ questionProgress: answerAll(QUESTIONS, '.....') })
    expect(r.overall.mastery).toBeCloseTo(1 - READINESS_PARAMS.cardWeight, 5)
    expect(r.overall.confidence).toBe('high')
  })

  it('counts a degenerate card state (stability 0) as 0, never NaN', () => {
    const s = review(undefined, 'good', NOW - 3 * DAY)
    const r = build({
      questionProgress: answerAll(QUESTIONS, '.'),
      cardProgress: CARDS.map((c) => ({ id: c.id, fsrs: { ...s, stability: 0 } })),
    })
    for (const o of r.byObjective.values()) {
      expect(Number.isFinite(o.cards.retrievability)).toBe(true)
      expect(Number.isFinite(o.mastery)).toBe(true)
    }
    expect(Number.isFinite(r.overall.mastery)).toBe(true)
    expect(Number.isFinite(r.overall.band.low)).toBe(true)
  })

  it('ignores progress for items not in the content, and malformed card state', () => {
    const r = build({
      questionProgress: [answered('q-removed', '.....')],
      cardProgress: [
        { id: CARDS[0].id, fsrs: { nonsense: true } },
        { id: 'c-removed', fsrs: review(undefined, 'good', NOW) },
      ],
    })
    expect(r.overall.mastery).toBe(0)
    expect(r.byObjective.get(CARDS[0].objective)!.cards.reviewed).toBe(0)
  })

  it('scores an objective with no content as 0 with low confidence', () => {
    const domains = [{ id: '1', weight: 12, objectives: [{ id: '1.1' }, { id: '1.9' }] }]
    const r = build({
      domains,
      questionProgress: answerAll(QUESTIONS, '.....'),
      cardProgress: reviewedCards(CARDS),
    })
    expect(r.byObjective.get('1.9')).toMatchObject({
      mastery: 0,
      confidence: 'low',
      questions: { total: 0, seen: 0 },
      cards: { total: 0, retention: null },
    })
    expect(r.byDomain.get('1')!.mastery).toBeCloseTo(0.5)
    // Content for objectives outside the objectives file is ignored.
    expect(r.byObjective.has('2.1')).toBe(false)
  })

  it('derives equally weighted domains from content when there is no objectives file', () => {
    const qs = items('q', 2, ['2.10', '2.9', '1.1'])
    const r = build({
      domains: null,
      questions: qs,
      cards: [],
      questionProgress: answerAll(qs.slice(0, 2), '.'),
    })
    expect([...r.byDomain.keys()]).toEqual(['1', '2'])
    expect(r.byDomain.get('2')!.objectives).toEqual(['2.9', '2.10'])
    expect(r.byDomain.get('1')!.share).toBe(0.5)
    expect(r.byObjective.get('2.10')!.mastery).toBeCloseTo(1)
    expect(r.overall.mastery).toBeCloseTo(0.25)
  })

  it('handles no domains at all', () => {
    const r = build({ domains: [], questions: [], cards: [] })
    expect(r.byDomain.size).toBe(0)
    expect(r.overall).toMatchObject({ mastery: 0, confidence: 'low', evidence: 0 })
  })

  it('keeps every band within 0..1 and around its estimate', () => {
    const r = build({
      questionProgress: [
        ...answerAll(QUESTIONS.slice(0, 12), '.x.'),
        ...answerAll(QUESTIONS.slice(12, 20), 'x', 60),
      ],
      cardProgress: reviewedCards(CARDS.slice(0, 7)),
    })
    const figures = [r.overall, ...r.byDomain.values(), ...r.byObjective.values()]
    for (const f of figures) {
      expect(f.band.low).toBeGreaterThanOrEqual(0)
      expect(f.band.high).toBeLessThanOrEqual(1)
      expect(f.band.low).toBeLessThanOrEqual(f.mastery)
      expect(f.band.high).toBeGreaterThanOrEqual(f.mastery)
    }
  })

  it('accepts parameter overrides and reports the parameters used', () => {
    const r = build({ params: { cardWeight: 0 }, cardProgress: reviewedCards(CARDS) })
    expect(r.overall.mastery).toBe(0)
    expect(r.params.cardWeight).toBe(0)
    expect(r.params.halfLifeDays).toBe(READINESS_PARAMS.halfLifeDays)
  })
})

describe('resolveReadinessParams', () => {
  it('returns the defaults with no overrides', () => {
    expect(resolveReadinessParams()).toEqual(READINESS_PARAMS)
    expect(resolveReadinessParams({})).toEqual(READINESS_PARAMS)
  })

  it('ignores undefined overrides and unknown keys', () => {
    const p = resolveReadinessParams({
      cardWeight: undefined,
      halfLifeDays: 45,
      ...({ bogus: 1 } as object),
    })
    expect(p.cardWeight).toBe(READINESS_PARAMS.cardWeight)
    expect(p.halfLifeDays).toBe(45)
    expect(p).not.toHaveProperty('bogus')
  })

  it.each([
    ['recentAttempts', 0],
    ['recentAttempts', 2.5],
    ['recencyRatio', 0],
    ['recencyRatio', 1.5],
    ['graceDays', -1],
    ['halfLifeDays', 0],
    ['pbqWeight', 0],
    ['coverageTarget', 0],
    ['coverageTarget', 1.2],
    ['cardWeight', -0.1],
    ['cardWeight', 1.1],
    ['cardTargetRetention', 0],
    ['bandZ', -1],
    ['mediumEvidence', -1],
    ['highEvidence', 4],
    ['halfLifeDays', NaN],
    ['bandZ', Infinity],
  ] as const)('rejects %s = %s', (key, value) => {
    expect(() => resolveReadinessParams({ [key]: value })).toThrow(new RegExp(key))
    expect(() => build({ params: { [key]: value } })).toThrow(RangeError)
  })

  it('accepts the edges of each range', () => {
    expect(() =>
      resolveReadinessParams({
        recentAttempts: 1,
        recencyRatio: 1,
        graceDays: 0,
        coverageTarget: 1,
        cardWeight: 0,
        cardTargetRetention: 1,
        bandZ: 0,
        mediumEvidence: 0,
        highEvidence: 0,
      }),
    ).not.toThrow()
    expect(() => resolveReadinessParams({ cardWeight: 1 })).not.toThrow()
  })
})

describe('docs/readiness.md', () => {
  it('lists every constant with its current default', () => {
    const rows = [...readinessDoc.matchAll(/^\| `(\w+)` +\| ([^|]+?) +\|/gm)].map(
      ([, name, value]) => [name, Number(value)] as const,
    )
    expect(Object.fromEntries(rows)).toEqual({ ...READINESS_PARAMS })
  })
})
