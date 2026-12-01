import { buildPbqStats, pbqItemStats, type PbqProgressLike, type PbqRef } from './pbq'

const domains = [
  { id: '1', objectives: [{ id: '1.1' }, { id: '1.2' }] },
  { id: '2', objectives: [{ id: '2.1' }] },
]

const pbqs: PbqRef[] = [
  { id: 'pbq-match-001', objective: '1.1', type: 'match' },
  { id: 'pbq-ordering-001', objective: '1.1', type: 'ordering' },
  { id: 'pbq-config-fill-001', objective: '2.1', type: 'config-fill' },
]

const progress = (id: string, ...scores: [at: number, earned: number, possible: number][]) =>
  ({
    id,
    attempts: scores.map(([at, earned, possible]) => ({ at, earned, possible })),
  }) satisfies PbqProgressLike

describe('pbqItemStats', () => {
  it('is null-filled with no attempts', () => {
    expect(pbqItemStats(pbqs[0], undefined)).toEqual({
      id: 'pbq-match-001',
      objective: '1.1',
      type: 'match',
      attempts: 0,
      best: null,
      last: null,
      lastAttemptAt: null,
    })
  })

  it('takes the best fraction and the latest attempt by time, whatever the order', () => {
    const s = pbqItemStats(pbqs[0], progress('x', [300, 1, 4], [100, 3, 4], [200, 0, 4]).attempts)
    expect(s).toMatchObject({ attempts: 3, best: 0.75, last: 0.25, lastAttemptAt: 300 })
  })

  it('compares attempts by fraction, not raw points', () => {
    const s = pbqItemStats(pbqs[0], progress('x', [1, 2, 4], [2, 2, 2]).attempts)
    expect(s.best).toBe(1)
  })
})

describe('buildPbqStats', () => {
  it('lists every PBQ and objective with empty stats when nothing is attempted', () => {
    const stats = buildPbqStats({ pbqs, progress: [], domains })
    expect([...stats.byPbq.keys()]).toEqual(pbqs.map((p) => p.id))
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '1.2', '2.1'])
    expect(stats.byObjective.get('1.1')).toEqual({
      id: '1.1',
      domain: '1',
      pbqs: 2,
      attempted: 0,
      attempts: 0,
      scoreSum: 0,
      meanScore: null,
      meanBest: null,
      lastAttemptAt: null,
      results: [],
    })
    expect(stats.byObjective.get('1.2')).toMatchObject({ pbqs: 0, attempts: 0 })
  })

  it('weights each attempt as the fraction earned and pools them per objective', () => {
    const stats = buildPbqStats({
      pbqs,
      domains,
      progress: [
        progress('pbq-match-001', [100, 1, 4], [300, 4, 4]),
        progress('pbq-ordering-001', [200, 1, 2]),
        progress('pbq-config-fill-001', [50, 0, 3]),
      ],
    })
    const o = stats.byObjective.get('1.1')!
    expect(o).toMatchObject({ pbqs: 2, attempted: 2, attempts: 3, lastAttemptAt: 300 })
    expect(o.scoreSum).toBeCloseTo(0.25 + 1 + 0.5)
    expect(o.meanScore).toBeCloseTo(1.75 / 3)
    // Best per PBQ: 1 and 0.5.
    expect(o.meanBest).toBeCloseTo(0.75)
    expect(o.results).toEqual([
      { pbqId: 'pbq-match-001', at: 100, score: 0.25 },
      { pbqId: 'pbq-ordering-001', at: 200, score: 0.5 },
      { pbqId: 'pbq-match-001', at: 300, score: 1 },
    ])
    expect(stats.byObjective.get('2.1')).toMatchObject({
      attempted: 1,
      attempts: 1,
      scoreSum: 0,
      meanScore: 0,
      meanBest: 0,
    })
    expect(stats.byPbq.get('pbq-match-001')).toMatchObject({ best: 1, last: 1 })
  })

  it('counts attempted PBQs once however many attempts they have', () => {
    const stats = buildPbqStats({
      pbqs,
      domains,
      progress: [progress('pbq-match-001', [1, 1, 4], [2, 2, 4], [3, 3, 4])],
    })
    expect(stats.byObjective.get('1.1')).toMatchObject({ attempted: 1, attempts: 3 })
  })

  it('ignores progress for PBQs that are not in the content', () => {
    const stats = buildPbqStats({
      pbqs,
      domains,
      progress: [progress('pbq-match-099', [1, 4, 4]), progress('pbq-match-001', [2, 1, 2])],
    })
    expect(stats.byPbq.has('pbq-match-099')).toBe(false)
    expect(stats.byObjective.get('1.1')).toMatchObject({ attempts: 1, scoreSum: 0.5 })
  })

  it('falls back to the objectives the PBQs use, in natural order, with no objectives file', () => {
    const refs: PbqRef[] = [
      { id: 'pbq-match-001', objective: '4.10', type: 'match' },
      { id: 'pbq-match-002', objective: '4.9', type: 'match' },
      { id: 'pbq-match-003', objective: '1.1', type: 'match' },
    ]
    const stats = buildPbqStats({ pbqs: refs, progress: [] })
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '4.9', '4.10'])
    expect(stats.byObjective.get('4.10')?.domain).toBe('4')
  })

  it('appends objectives that have PBQs but are missing from the objectives file', () => {
    const stats = buildPbqStats({
      pbqs: [...pbqs, { id: 'pbq-match-002', objective: '3.1', type: 'match' }],
      progress: [],
      domains,
    })
    expect([...stats.byObjective.keys()]).toEqual(['1.1', '1.2', '2.1', '3.1'])
    expect(stats.byObjective.get('3.1')).toMatchObject({ domain: '3', pbqs: 1 })
  })

  it('handles no PBQs at all', () => {
    const stats = buildPbqStats({ pbqs: [], progress: [], domains: null })
    expect(stats.byPbq.size).toBe(0)
    expect(stats.byObjective.size).toBe(0)
  })
})
