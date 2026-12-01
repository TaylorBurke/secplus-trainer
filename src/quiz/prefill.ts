import type { Question } from '../lib/content/schema'
import { domainOf, SESSION_LENGTHS, type QuizFilter } from '../lib/quiz'

/** Quiz settings carried by a link such as `/quiz?mode=weak&n=10&start=1`. */
export interface QuizPrefill {
  filter: QuizFilter
  length: number
  /** Start the session as soon as progress has loaded, skipping the setup screen. */
  start: boolean
}

/**
 * Reads `mode` (all, weak, unseen, domain, objective; objective when only `objective` is given), `domain`/`objective`
 * (the ID the mode needs), `n` (one of the offered lengths) and `start=1`.
 * Returns undefined when there is no usable `mode`.
 */
export function parseQuizPrefill(params: URLSearchParams): QuizPrefill | undefined {
  // A bare `?objective=2.4` (the Objectives page links) means objective mode.
  const mode = params.get('mode') ?? (params.get('objective') ? 'objective' : null)
  let filter: QuizFilter | undefined
  if (mode === 'all' || mode === 'weak' || mode === 'unseen') filter = { kind: mode }
  else if (mode === 'domain' && params.get('domain'))
    filter = { kind: 'domain', domain: params.get('domain')! }
  else if (mode === 'objective' && params.get('objective'))
    filter = { kind: 'objective', objective: params.get('objective')! }
  if (!filter) return undefined
  const n = Number(params.get('n'))
  const length = (SESSION_LENGTHS as readonly number[]).includes(n) ? n : SESSION_LENGTHS[0]
  return { filter, length, start: params.get('start') === '1' }
}

/** A link to `/quiz` that starts (or, without `start`, pre-fills) a session. */
export function quizLink(filter: QuizFilter, length = 10, start = true): string {
  const p = new URLSearchParams()
  if (filter.kind === 'questions') return '/quiz'
  p.set('mode', filter.kind)
  if (filter.kind === 'domain') p.set('domain', filter.domain)
  if (filter.kind === 'objective') p.set('objective', filter.objective)
  p.set('n', String(length))
  if (start) p.set('start', '1')
  return `/quiz?${p.toString()}`
}

/**
 * The prefill if what it names can be quizzed: an objective or domain that
 * has questions. An unknown or unquizzable one is ignored (undefined), so the
 * page opens on its defaults instead of silently quizzing something else.
 */
export function validatePrefill(
  prefill: QuizPrefill | undefined,
  questions: readonly Question[],
): QuizPrefill | undefined {
  if (!prefill) return undefined
  const { filter } = prefill
  if (filter.kind === 'objective' && !questions.some((q) => q.objective === filter.objective)) {
    return undefined
  }
  if (filter.kind === 'domain' && !questions.some((q) => domainOf(q.objective) === filter.domain)) {
    return undefined
  }
  return prefill
}
