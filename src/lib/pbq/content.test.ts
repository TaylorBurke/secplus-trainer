/**
 * Every PBQ shipped in content/pbqs must score full marks for its own stored
 * solution, so a content edit can never leave a PBQ that nobody can pass.
 */
import { content } from '../content/loader'
import type { Pbq } from '../content/schema'
import { scorePbq } from './score'
import type { PbqResponse } from './types'

/** The learner response that exactly reproduces a PBQ's stored solution. */
function solutionResponse(pbq: Pbq): PbqResponse {
  switch (pbq.type) {
    case 'match':
      return { placements: { ...pbq.solution.placements } }
    case 'ordering':
      return { order: [...pbq.solution.order] }
    case 'log-analysis':
      return { answers: { ...pbq.solution.answers } }
    case 'config-fill':
      return {
        blanks: Object.fromEntries(
          Object.entries(pbq.solution.blanks).map(([id, accepted]) => [id, accepted[0]]),
        ),
      }
  }
}

describe('shipped PBQs', () => {
  it('has PBQs to check', () => {
    expect(content.pbqs.length).toBeGreaterThan(0)
  })

  it.each(content.pbqs.map((p) => [p.id, p] as const))(
    '%s scores full marks for its stored solution',
    (_id, pbq) => {
      const s = scorePbq(pbq, solutionResponse(pbq))
      expect(s.possible).toBeGreaterThan(0)
      expect(s.earned).toBe(s.possible)
      expect(s.items.every((i) => i.correct)).toBe(true)
    },
  )
})
