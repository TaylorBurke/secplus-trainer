/**
 * Starting responses: what a renderer shows before the learner does anything,
 * and what Reset goes back to.
 */
import type { Pbq, PbqType } from '../content/schema'
import { shuffle, type Rng } from '../quiz/random'
import type { PbqOf, PbqResponse } from './types'

/** How many reshuffles to try so a full ordering doesn't start already solved. */
const MAX_RESHUFFLES = 10

/**
 * ordering: the full variant starts with every item, shuffled and (when the
 * items allow it) not already in the solution order. The subset variant
 * starts with nothing picked; the renderer shows the pool.
 */
function initialOrdering(pbq: PbqOf<'ordering'>, rng: Rng): PbqResponse<'ordering'> {
  if (pbq.payload.pick !== undefined) return { order: [] }
  const ids = pbq.payload.items.map((i) => i.id)
  const solved = pbq.solution.order.join('\u0000')
  let order = shuffle(ids, rng)
  for (let i = 0; i < MAX_RESHUFFLES && order.join('\u0000') === solved; i++) {
    order = shuffle(ids, rng)
  }
  return { order }
}

export const initialResponses: {
  [T in PbqType]: (pbq: PbqOf<T>, rng: Rng) => PbqResponse<T>
} = {
  match: () => ({ placements: {} }),
  ordering: initialOrdering,
  'log-analysis': () => ({ answers: {} }),
  'config-fill': () => ({ blanks: {} }),
}

/** The starting response for any PBQ. `rng` drives any shuffling (default `Math.random`). */
export function initialResponse<T extends PbqType>(pbq: PbqOf<T>, rng?: Rng): PbqResponse<T>
export function initialResponse(pbq: Pbq, rng: Rng = Math.random): PbqResponse {
  const make = initialResponses[pbq.type] as (p: Pbq, r: Rng) => PbqResponse
  return make(pbq, rng)
}
