/**
 * Shared PBQ types: the learner's response for each type and the uniform
 * score every scorer returns. Renderers (#15 to #18) edit a response; the
 * shell scores it with the type's scorer and records `earned / possible`.
 */
import type { Pbq, PbqType } from '../content/schema'

/** The PBQ content type for one `type`, e.g. `PbqOf<'match'>` is `MatchPbq`. */
export type PbqOf<T extends PbqType> = Extract<Pbq, { type: T }>

/**
 * match: item ID to the target ID it was dropped on. A missing key or `null`
 * means the item was left in the pool.
 */
export interface MatchResponse {
  placements: Record<string, string | null>
}

/**
 * ordering: item IDs in the order the learner arranged them. For the subset
 * variant (`payload.pick`), only the picked items, in order.
 */
export interface OrderingResponse {
  order: string[]
}

/**
 * log-analysis: question ID to the answer. `single` and `dropdown` take one
 * option index; `multi` takes option indexes; `lines` takes 1-based line
 * numbers. A missing key means unanswered.
 */
export interface LogAnalysisResponse {
  answers: Record<string, number | number[]>
}

/** config-fill: blank ID to the chosen option. A missing key means unanswered. */
export interface ConfigFillResponse {
  blanks: Record<string, string>
}

/** The response shape for each PBQ type. */
export interface PbqResponseMap {
  match: MatchResponse
  ordering: OrderingResponse
  'log-analysis': LogAnalysisResponse
  'config-fill': ConfigFillResponse
}

export type PbqResponse<T extends PbqType = PbqType> = PbqResponseMap[T]

/** One scored unit: an item (match), a position (ordering), a question or a blank. */
export interface ScoredItem {
  /** Item, position, question or blank ID; unique within the score. */
  id: string
  /** What was scored, for the breakdown (an item label, "Position 2", a question prompt). */
  label: string
  correct: boolean
  /** The learner's answer as display text. */
  response: string
  /** The correct answer as display text (several accepted values joined with "or"). */
  expected: string
  /** Per-item explanation, when the content has one (log-analysis questions). */
  explanation?: string
}

/**
 * The result of scoring one attempt. Every type scores one point per unit, so
 * partial credit is `earned / possible` whatever the type.
 */
export interface PbqScore {
  earned: number
  possible: number
  items: ScoredItem[]
}
