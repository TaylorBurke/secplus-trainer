/**
 * PBQ type registry: each `type` maps to its renderer, scorer and starting
 * response. The shell (`components/pbq/PbqRunner`) looks the type up here and
 * never branches on it.
 *
 * To add a renderer (#15 to #18), replace `PlaceholderRenderer` for its type
 * and drop `placeholder: true`. Scoring already lives in `src/lib/pbq`.
 */
import type { Pbq, PbqType } from '../lib/content/schema'
import { initialResponses, scorers } from '../lib/pbq'
import { MatchRenderer } from './MatchRenderer'
import { ConfigFillRenderer } from './ConfigFillRenderer'
import { LogAnalysisRenderer } from './LogAnalysisRenderer'
import { OrderingRenderer } from './OrderingRenderer'
import type { PbqRegistry, PbqTypeDef } from './types'

export type { PbqRegistry, PbqRendererProps, PbqTypeDef } from './types'

export const pbqRegistry: PbqRegistry = {
  match: {
    label: 'Match',
    Renderer: MatchRenderer,
    score: scorers.match,
    initialResponse: initialResponses.match,
  },
  ordering: {
    label: 'Ordering',
    Renderer: OrderingRenderer,
    score: scorers.ordering,
    initialResponse: initialResponses.ordering,
  },
  'log-analysis': {
    label: 'Log analysis',
    Renderer: LogAnalysisRenderer,
    score: scorers['log-analysis'],
    initialResponse: initialResponses['log-analysis'],
    cramped: true,
  },
  'config-fill': {
    label: 'Config fill-in',
    Renderer: ConfigFillRenderer,
    score: scorers['config-fill'],
    initialResponse: initialResponses['config-fill'],
    cramped: true,
  },
}

/**
 * The entry for a PBQ's type, loosened so the shell can hold any PBQ's
 * response in one state variable. The registry's mapped type guarantees each
 * entry matches its own type, so this is safe for `pbq` and its response.
 */
export function pbqTypeDef(registry: PbqRegistry, pbq: Pbq): PbqTypeDef<PbqType> {
  return registry[pbq.type] as unknown as PbqTypeDef<PbqType>
}
