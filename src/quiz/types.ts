import type { DomainWeight } from '../lib/quiz'

/** A domain with its objectives, as in `objectives.json`; used for labels and pickers. */
export interface DomainInfo extends DomainWeight {
  title: string
  objectives: { id: string; title: string }[]
}
