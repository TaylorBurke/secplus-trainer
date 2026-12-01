/**
 * PBQ result stats per PBQ and per objective, for the PBQ list (#14), the
 * Objectives page (#22) and readiness (#20).
 *
 * Pure: content and progress are passed in. The store's `PbqProgress`
 * records fit `PbqProgressLike`.
 *
 * A PBQ attempt counts as the fraction it earned (`earned / possible`, 0 to
 * 1), the way a question attempt counts as 0 or 1. So readiness can pool the
 * two: `(question correct + PBQ scoreSum) / (question attempts + PBQ
 * attempts)`, or weight each entry of `results` by its age.
 *
 * The store keeps the latest `PBQ_ATTEMPT_CAP` attempts per PBQ, so every
 * figure here (including `best`) covers that recent history, not a lifetime.
 * Progress for PBQ IDs that aren't in the content is ignored.
 */
import { domainOf } from '../quiz/select'
import type { DomainRef } from './attempts'

/** One PBQ attempt; the store's `PbqAttempt` has this shape. */
export interface PbqAttemptLike {
  at: number
  earned: number
  possible: number
}

/** Attempt history for one PBQ; the store's `PbqProgress` has this shape. */
export interface PbqProgressLike {
  id: string
  attempts: readonly PbqAttemptLike[]
}

/** The fields of a PBQ the stats need; content `Pbq`s fit. */
export interface PbqRef {
  id: string
  objective: string
  type: string
}

/** One attempt as a fraction, tagged with its PBQ. */
export interface PbqResult {
  pbqId: string
  at: number
  /** `earned / possible`, from 0 to 1. */
  score: number
}

export interface PbqItemStats {
  id: string
  objective: string
  type: string
  /** Stored attempts (at most `PBQ_ATTEMPT_CAP`). */
  attempts: number
  /** Highest fraction over stored attempts, or null with none. */
  best: number | null
  /** Fraction of the latest attempt, or null with none. */
  last: number | null
  /** Epoch ms of the latest attempt, or null with none. */
  lastAttemptAt: number | null
}

export interface PbqObjectiveStats {
  /** Objective ID. */
  id: string
  domain: string
  /** PBQs in the content for this objective. */
  pbqs: number
  /** PBQs with at least one attempt. */
  attempted: number
  /** Attempts across the objective's PBQs. */
  attempts: number
  /** Sum of each attempt's fraction; pools with question `correct` counts. */
  scoreSum: number
  /** `scoreSum / attempts`, or null with no attempts. */
  meanScore: number | null
  /** Mean of each attempted PBQ's best fraction, or null with none attempted. */
  meanBest: number | null
  lastAttemptAt: number | null
  /** Every attempt, oldest first, for recency weighting. */
  results: PbqResult[]
}

export interface PbqStats {
  /** Every PBQ in the content, in content order. */
  byPbq: Map<string, PbqItemStats>
  /**
   * Objectives in `domains` order (every one listed, with or without PBQs),
   * then any other objective that has PBQs, in natural ID order.
   */
  byObjective: Map<string, PbqObjectiveStats>
}

export interface PbqStatsInput {
  pbqs: readonly PbqRef[]
  progress: Iterable<PbqProgressLike>
  /** The objectives file's domains (`content.objectives?.domains`), or null. */
  domains?: readonly DomainRef[] | null
}

const fraction = (a: PbqAttemptLike) => (a.possible > 0 ? a.earned / a.possible : 0)

/** Stats for one PBQ from its attempt history. */
export function pbqItemStats(
  pbq: PbqRef,
  attempts: readonly PbqAttemptLike[] | undefined,
): PbqItemStats {
  let best: number | null = null
  let latest: PbqAttemptLike | undefined
  for (const a of attempts ?? []) {
    const f = fraction(a)
    if (best === null || f > best) best = f
    if (!latest || a.at >= latest.at) latest = a
  }
  return {
    id: pbq.id,
    objective: pbq.objective,
    type: pbq.type,
    attempts: attempts?.length ?? 0,
    best,
    last: latest ? fraction(latest) : null,
    lastAttemptAt: latest?.at ?? null,
  }
}

/** Per-PBQ and per-objective PBQ stats. See the module comment for each figure. */
export function buildPbqStats({ pbqs, progress, domains }: PbqStatsInput): PbqStats {
  const history = new Map<string, readonly PbqAttemptLike[]>()
  for (const r of progress) history.set(r.id, r.attempts)

  const byPbq = new Map<string, PbqItemStats>()
  for (const p of pbqs) byPbq.set(p.id, pbqItemStats(p, history.get(p.id)))

  const objectiveDomain = new Map<string, string>()
  for (const d of domains ?? []) {
    for (const o of d.objectives) objectiveDomain.set(o.id, d.id)
  }
  const extra = [...new Set(pbqs.map((p) => p.objective))]
    .filter((o) => !objectiveDomain.has(o))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  for (const o of extra) objectiveDomain.set(o, domainOf(o))

  const byObjective = new Map<string, PbqObjectiveStats>()
  for (const [id, domain] of objectiveDomain) {
    byObjective.set(id, {
      id,
      domain,
      pbqs: 0,
      attempted: 0,
      attempts: 0,
      scoreSum: 0,
      meanScore: null,
      meanBest: null,
      lastAttemptAt: null,
      results: [],
    })
  }

  const bestSums = new Map<string, number>()
  for (const p of pbqs) {
    const o = byObjective.get(p.objective)!
    const item = byPbq.get(p.id)!
    o.pbqs++
    if (item.attempts === 0) continue
    o.attempted++
    bestSums.set(o.id, (bestSums.get(o.id) ?? 0) + item.best!)
    for (const a of history.get(p.id) ?? []) {
      const score = fraction(a)
      o.attempts++
      o.scoreSum += score
      o.results.push({ pbqId: p.id, at: a.at, score })
    }
    if (o.lastAttemptAt === null || item.lastAttemptAt! > o.lastAttemptAt) {
      o.lastAttemptAt = item.lastAttemptAt
    }
  }
  for (const o of byObjective.values()) {
    o.results.sort((a, b) => a.at - b.at)
    if (o.attempts > 0) o.meanScore = o.scoreSum / o.attempts
    if (o.attempted > 0) o.meanBest = bestSums.get(o.id)! / o.attempted
  }

  return { byPbq, byObjective }
}
