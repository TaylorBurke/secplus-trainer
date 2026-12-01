import { PbqSchema } from '../content/schema'
import { createRng } from '../quiz/random'
import { initialResponse } from './response'
import {
  DISTRACTOR,
  NO_ANSWER,
  NOT_PLACED,
  scoreConfigFill,
  scoreFraction,
  scoreLogAnalysis,
  scoreMatch,
  scoreOrdering,
  scorePbq,
} from './score'
import {
  configFillFixture as config,
  fixturePbqs,
  logAnalysisFixture as log,
  matchFixture as match,
  orderingFixture as ordering,
} from './testing'
import type { PbqOf, PbqScore } from './types'

const correctness = (s: PbqScore) => Object.fromEntries(s.items.map((i) => [i.id, i.correct]))

/** A response object that is not what the type expects, to prove scorers never throw. */
const junk: unknown[] = [undefined, null, 42, 'x', [], {}, { placements: 'x' }, { order: {} }]

describe('fixtures', () => {
  it('has one valid fixture per type', () => {
    expect(fixturePbqs.map((p) => p.type).sort()).toEqual([
      'config-fill',
      'log-analysis',
      'match',
      'ordering',
    ])
  })
})

describe('scoreMatch', () => {
  const score = (placements: Record<string, string | null>) =>
    scoreMatch(match.payload, match.solution, { placements })

  it('gives full marks for the solution, distractor left out', () => {
    const s = score({ lock: 'physical', fence: 'physical', acl: 'technical', coffee: null })
    expect(s).toMatchObject({ earned: 4, possible: 4 })
    expect(s.items.every((i) => i.correct)).toBe(true)
  })

  it('counts one point per item, distractors included, in payload order', () => {
    const s = score({ lock: 'physical', fence: 'technical' })
    expect(s.possible).toBe(4)
    expect(correctness(s)).toEqual({ lock: true, fence: false, acl: false, coffee: true })
    expect(s.earned).toBe(2)
    expect(s.items.map((i) => i.id)).toEqual(['lock', 'fence', 'acl', 'coffee'])
  })

  it('marks a distractor wrong when it is placed on any target', () => {
    const s = score({ lock: 'physical', fence: 'physical', acl: 'technical', coffee: 'physical' })
    expect(correctness(s).coffee).toBe(false)
    expect(s.earned).toBe(3)
  })

  it('scores 0 when nothing is placed, so distractors are not free points', () => {
    const empty = score({})
    expect(empty).toMatchObject({ earned: 0, possible: 4 })
    expect(empty.items.map((i) => i.response)).toEqual(Array(4).fill(NO_ANSWER))
    expect(score({ lock: null, coffee: null }).earned).toBe(0)
  })

  it('treats a placement on an unknown target as not placed', () => {
    const s = score({ lock: 'nowhere', acl: 'technical' })
    expect(correctness(s)).toEqual({ lock: false, fence: false, acl: true, coffee: true })
    expect(s.items[0].response).toBe(NOT_PLACED)
  })

  it('ignores unknown items and inherited keys', () => {
    const placements = Object.create({ lock: 'physical' }) as Record<string, string>
    placements.stranger = 'physical'
    placements.acl = 'technical'
    const s = scoreMatch(match.payload, match.solution, { placements })
    expect(correctness(s)).toEqual({ lock: false, fence: false, acl: true, coffee: true })
    expect(s.possible).toBe(4)
  })

  it('shows labels for the response and the expected target', () => {
    const s = score({ lock: 'technical' })
    expect(s.items[0]).toEqual({
      id: 'lock',
      label: 'Door lock',
      correct: false,
      response: 'Technical',
      expected: 'Physical',
    })
    expect(s.items[3]).toMatchObject({ label: 'Coffee machine', expected: DISTRACTOR })
  })

  it.each(junk)('never throws on a malformed response (%j)', (r) => {
    expect(scoreMatch(match.payload, match.solution, r as never)).toMatchObject({
      earned: 0,
      possible: 4,
    })
  })
})

describe('scoreOrdering', () => {
  const score = (order: string[], pbq: PbqOf<'ordering'> = ordering) =>
    scoreOrdering(pbq.payload, pbq.solution, { order })

  it('gives full marks for the solution order', () => {
    expect(score(['collect', 'baseline', 'alert'])).toMatchObject({ earned: 3, possible: 3 })
  })

  it('gives one point per item in the correct position', () => {
    const s = score(['collect', 'alert', 'baseline'])
    expect(correctness(s)).toEqual({ 'position-1': true, 'position-2': false, 'position-3': false })
    expect(s.earned).toBe(1)
  })

  it('subset variant: a wrong pick costs its position only', () => {
    const s = score(['collect', 'ignore', 'alert'])
    expect(s.earned).toBe(2)
    expect(s.items[1]).toEqual({
      id: 'position-2',
      label: 'Position 2',
      correct: false,
      response: 'Ignore warnings',
      expected: 'Establish a baseline',
    })
  })

  it('subset variant: possible is pick, extra entries are ignored, short lists lose the rest', () => {
    expect(score(['collect', 'baseline', 'alert', 'ignore'])).toMatchObject({
      earned: 3,
      possible: 3,
    })
    const short = score(['collect'])
    expect(short).toMatchObject({ earned: 1, possible: 3 })
    expect(short.items[2].response).toBe(NO_ANSWER)
    expect(score([])).toMatchObject({ earned: 0, possible: 3 })
  })

  it('full variant: every item is a position', () => {
    const full = PbqSchema.parse({
      ...ordering,
      id: 'pbq-ordering-002',
      payload: { items: ordering.payload.items.slice(0, 3) },
    }) as PbqOf<'ordering'>
    expect(score(['collect', 'baseline', 'alert'], full)).toMatchObject({ earned: 3, possible: 3 })
    expect(score(['alert', 'baseline', 'collect'], full).earned).toBe(1)
  })

  it('does not credit a repeated item twice or unknown IDs', () => {
    expect(score(['collect', 'collect', 'collect']).earned).toBe(1)
    const s = score(['nope', 'baseline', 'alert'])
    expect(s.earned).toBe(2)
    expect(s.items[0].response).toBe(NO_ANSWER)
  })

  it.each(junk)('never throws on a malformed response (%j)', (r) => {
    expect(scoreOrdering(ordering.payload, ordering.solution, r as never)).toMatchObject({
      earned: 0,
      possible: 3,
    })
  })
})

describe('scoreLogAnalysis', () => {
  const right = { kind: 0, which: [0, 2], src: 1, bad: [2, 3] }
  const score = (answers: Record<string, unknown>) =>
    scoreLogAnalysis(log.payload, log.solution, { answers } as never)

  it('gives full marks for the solution, one point per question', () => {
    const s = score(right)
    expect(s).toMatchObject({ earned: 4, possible: 4 })
    expect(s.items.map((i) => i.id)).toEqual(['kind', 'which', 'src', 'bad'])
  })

  it('single and dropdown: exact option index', () => {
    expect(correctness(score({ ...right, kind: 1, src: 1 }))).toMatchObject({
      kind: false,
      src: true,
    })
    // An out-of-range or non-integer index is no answer.
    const s = score({ ...right, kind: 7, src: 1.5 })
    expect(correctness(s)).toMatchObject({ kind: false, src: false })
    expect(s.items[0].response).toBe(NO_ANSWER)
    // An array for a single-choice question is wrong.
    expect(correctness(score({ ...right, kind: [0] })).kind).toBe(false)
  })

  it('multi: needs exactly the right set, in any order; no partial credit', () => {
    expect(correctness(score({ ...right, which: [2, 0] })).which).toBe(true)
    expect(correctness(score({ ...right, which: [0, 2, 2] })).which).toBe(true)
    expect(correctness(score({ ...right, which: [0] })).which).toBe(false)
    expect(correctness(score({ ...right, which: [0, 1, 2] })).which).toBe(false)
    expect(correctness(score({ ...right, which: [] })).which).toBe(false)
    expect(correctness(score({ ...right, which: 0 })).which).toBe(false)
  })

  it('lines: exact match of the selected line numbers only', () => {
    expect(correctness(score({ ...right, bad: [3, 2] })).bad).toBe(true)
    expect(correctness(score({ ...right, bad: [2] })).bad).toBe(false)
    expect(correctness(score({ ...right, bad: [1, 2, 3] })).bad).toBe(false)
    expect(correctness(score({ ...right, bad: ['2', '3'] })).bad).toBe(false)
  })

  it('counts unanswered questions as wrong', () => {
    const s = score({ kind: 0 })
    expect(s).toMatchObject({ earned: 1, possible: 4 })
    expect(s.items.slice(1).map((i) => i.response)).toEqual([NO_ANSWER, NO_ANSWER, NO_ANSWER])
  })

  it('shows option text, line numbers and per-question explanations', () => {
    const s = score({ kind: 1, which: [1], src: 0, bad: [1] })
    expect(s.items[0]).toMatchObject({
      label: 'What does the log show?',
      response: 'Normal use',
      expected: 'Password guessing',
    })
    expect(s.items[1]).toMatchObject({ response: 'root', expected: 'amy; bob' })
    expect(s.items[3]).toMatchObject({
      response: 'Line 1',
      expected: 'Lines 2, 3',
      explanation: 'Lines 2 and 3 are the failed root logins.',
    })
    expect(s.items[0].explanation).toBeUndefined()
  })

  it('ignores inherited keys', () => {
    const answers = Object.create({ kind: 0 }) as Record<string, number>
    expect(correctness(scoreLogAnalysis(log.payload, log.solution, { answers })).kind).toBe(false)
  })

  it.each(junk)('never throws on a malformed response (%j)', (r) => {
    expect(scoreLogAnalysis(log.payload, log.solution, r as never)).toMatchObject({
      earned: 0,
      possible: 4,
    })
  })
})

describe('scoreConfigFill', () => {
  const right = { 'web-port': '443', 'web-action': 'Allow', 'rest-action': 'Deny' }
  const score = (blanks: Record<string, unknown>) =>
    scoreConfigFill(config.payload, config.solution, { blanks } as never)

  it('gives full marks for the solution, one point per blank in table order', () => {
    const s = score(right)
    expect(s).toMatchObject({ earned: 3, possible: 3 })
    expect(s.items.map((i) => i.id)).toEqual(['web-port', 'web-action', 'rest-action'])
  })

  it('accepts any of several accepted values', () => {
    expect(score({ ...right, 'web-port': '80' }).earned).toBe(3)
    expect(correctness(score({ ...right, 'web-port': '22' }))['web-port']).toBe(false)
  })

  it('needs an exact string match', () => {
    expect(correctness(score({ ...right, 'web-action': 'allow' }))['web-action']).toBe(false)
    expect(correctness(score({ ...right, 'web-port': 443 }))['web-port']).toBe(false)
  })

  it('counts unanswered blanks as wrong and ignores unknown blanks', () => {
    const s = score({ 'rest-action': 'Deny', extra: 'Allow' })
    expect(s).toMatchObject({ earned: 1, possible: 3 })
    expect(s.items[0]).toEqual({
      id: 'web-port',
      label: 'Row 1, Port',
      correct: false,
      response: NO_ANSWER,
      expected: '443 or 80',
    })
    expect(s.items[2].label).toBe('Row 2, Action')
  })

  it.each(junk)('never throws on a malformed response (%j)', (r) => {
    expect(scoreConfigFill(config.payload, config.solution, r as never)).toMatchObject({
      earned: 0,
      possible: 3,
    })
  })
})

describe('scorePbq', () => {
  it('dispatches on type', () => {
    expect(scorePbq(match, { placements: { lock: 'physical' } }).possible).toBe(4)
    expect(scorePbq(ordering, { order: ['collect'] }).earned).toBe(1)
    expect(scorePbq(log, { answers: { kind: 0 } }).earned).toBe(1)
    expect(scorePbq(config, { blanks: { 'rest-action': 'Deny' } }).earned).toBe(1)
  })

  it('is pure: the same input always gives the same score and the input is untouched', () => {
    const response = { placements: { lock: 'physical', coffee: null } }
    const copy = structuredClone(response)
    expect(scorePbq(match, response)).toEqual(scorePbq(match, response))
    expect(response).toEqual(copy)
  })

  it.each(fixturePbqs)('scores the starting response of $id without credit', (pbq) => {
    const s = scorePbq(pbq, initialResponse(pbq, createRng(pbq.id)))
    expect(s.possible).toBeGreaterThan(0)
    // The full-order variant may land a position by chance; the others start empty.
    if (pbq.type !== 'ordering' || pbq.payload.pick !== undefined) expect(s.earned).toBe(0)
  })
})

describe('scoreFraction', () => {
  it('is earned / possible, or 0 when nothing was possible', () => {
    expect(scoreFraction({ earned: 3, possible: 4 })).toBe(0.75)
    expect(scoreFraction({ earned: 0, possible: 0 })).toBe(0)
  })
})

describe('initialResponse', () => {
  it('starts match, log-analysis and config-fill empty, and the ordering subset with no picks', () => {
    expect(initialResponse(match)).toEqual({ placements: {} })
    expect(initialResponse(log)).toEqual({ answers: {} })
    expect(initialResponse(config)).toEqual({ blanks: {} })
    expect(initialResponse(ordering)).toEqual({ order: [] })
  })

  it('shuffles every item for a full ordering, never starting solved when it can avoid it', () => {
    const full = PbqSchema.parse({
      ...ordering,
      id: 'pbq-ordering-002',
      payload: { items: ordering.payload.items.slice(0, 2) },
      solution: { order: ['collect', 'baseline'] },
    }) as PbqOf<'ordering'>
    for (let seed = 0; seed < 20; seed++) {
      const { order } = initialResponse(full, createRng(seed))
      expect(order).toEqual(['baseline', 'collect'])
    }
  })

  it('is deterministic for a seeded rng', () => {
    const full = PbqSchema.parse({
      ...ordering,
      id: 'pbq-ordering-002',
      payload: { items: ordering.payload.items },
      solution: { order: ['collect', 'baseline', 'alert', 'ignore'] },
    }) as PbqOf<'ordering'>
    const a = initialResponse(full, createRng('s'))
    expect(initialResponse(full, createRng('s'))).toEqual(a)
    expect([...a.order].sort()).toEqual(['alert', 'baseline', 'collect', 'ignore'])
  })
})
