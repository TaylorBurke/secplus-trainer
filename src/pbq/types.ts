/**
 * The contract between the PBQ shell and each type's renderer (#15 to #18).
 *
 * The shell owns the response: it passes `response` down and stores whatever
 * the renderer hands to `onChange`, so Reset and Submit work the same for
 * every type. A renderer never scores or records anything itself.
 */
import type { ComponentType } from 'react'
import type { PbqType } from '../lib/content/schema'
import type { PbqOf, PbqResponse, PbqScore } from '../lib/pbq'
import type { Rng } from '../lib/quiz/random'

export interface PbqRendererProps<T extends PbqType = PbqType> {
  pbq: PbqOf<T>
  /** The current response; treat it as immutable and pass a new object to `onChange`. */
  response: PbqResponse<T>
  onChange: (next: PbqResponse<T>) => void
  /** True once submitted: show the response read-only. */
  disabled: boolean
  /** The score once submitted, so the renderer can mark items right or wrong in place. */
  score?: PbqScore
}

export interface PbqTypeDef<T extends PbqType = PbqType> {
  /** Display name, e.g. "Match". */
  label: string
  Renderer: ComponentType<PbqRendererProps<T>>
  /** Pure scorer (see `src/lib/pbq/score.ts`). */
  score: (pbq: PbqOf<T>, response: PbqResponse<T>) => PbqScore
  /** The response before the learner acts, and what Reset returns to. */
  initialResponse: (pbq: PbqOf<T>, rng: Rng) => PbqResponse<T>
  /**
   * The renderer is a stand-in: the shell shows it but disables Submit, so no
   * empty attempts get recorded. Remove when the real renderer lands.
   */
  placeholder?: boolean
  /** Wide exhibits or tables: the shell shows a "best on a larger screen" note on phones. */
  cramped?: boolean
}

/** One entry per PBQ type. */
export type PbqRegistry = { [T in PbqType]: PbqTypeDef<T> }
