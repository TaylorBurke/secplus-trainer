/**
 * Readiness model (#20): per-objective mastery from quiz answers, PBQ results
 * and card retention, rolled up per domain and weighted by exam percentage.
 * The result is an estimate of how well the material is covered and retained,
 * not a predicted exam score.
 *
 * Pure: content, progress and the time are passed in; nothing here imports
 * React or the store. The formula and every constant are documented in
 * `docs/readiness.md`; the constants live in `READINESS_PARAMS` under the
 * same names so they can be tuned in one place.
 *
 * Per objective:
 *
 *   freshness(age)  = 1 for age <= graceDays, then halves every halfLifeDays
 *   attempt weight  = recencyRatio^rank * freshness(age) * itemWeight
 *                     (rank 0 = the item's latest attempt; only the latest
 *                     `recentAttempts` attempts of each item count;
 *                     itemWeight is 1 for a question, pbqWeight for a PBQ)
 *   accuracy        = sum(weight * score) / sum(weight)       (score 0..1)
 *   coverage        = sum(itemWeight * freshness(latest attempt))
 *                     / sum(itemWeight)                       (over all items)
 *   coverageFactor  = min(1, coverage / coverageTarget)
 *   practice        = accuracy * coverageFactor               (0 with no attempts)
 *   retention       = min(1, mean card retrievability / cardTargetRetention)
 *   mastery         = practice                                 (no cards)
 *                   = (1 - cardWeight) * practice + cardWeight * retention
 *
 * Evidence (for the band and confidence) counts each attempt once, scaled by
 * freshness and item weight, so old data counts for less. Half-width of the
 * band = min(1, bandZ * 0.5 / sqrt(evidence + 1)). A domain is the plain mean
 * of its objectives; overall is the domains weighted by exam percentage.
 */
import type { ProgressLike } from '../quiz/accuracy'
import { domainOf } from '../quiz/select'
import type { PbqAttemptLike, PbqProgressLike } from '../stats/pbq'
import { retrievability } from '../cards/scheduler'
import { parseReviewedState } from '../cards/state'

const DAY_MS = 24 * 60 * 60 * 1000

/** Tunable constants. See `docs/readiness.md` for what each one does. */
export interface ReadinessParams {
  /** Latest attempts per question or PBQ that count (the store keeps up to 20). */
  recentAttempts: number
  /** Weight of each older attempt relative to the next newer one, within an item (0..1]. */
  recencyRatio: number
  /** Days an attempt keeps full weight before it starts to fade. */
  graceDays: number
  /** Days after the grace period for an attempt's weight to halve. */
  halfLifeDays: number
  /** How many questions one PBQ (and one PBQ attempt) is worth. */
  pbqWeight: number
  /** Fresh coverage that earns full credit (0..1); below it, practice scales down. */
  coverageTarget: number
  /** Share of mastery from card retention, when the objective has cards (0..1). */
  cardWeight: number
  /** Mean card retrievability that earns full card credit (FSRS schedules for 0.9). */
  cardTargetRetention: number
  /** Width multiplier of the band (1.645 is a two-sided 90% normal interval). */
  bandZ: number
  /** Evidence at which confidence becomes medium. */
  mediumEvidence: number
  /** Evidence at which confidence becomes high. */
  highEvidence: number
}

export const READINESS_PARAMS: Readonly<ReadinessParams> = Object.freeze({
  recentAttempts: 5,
  recencyRatio: 0.7,
  graceDays: 7,
  halfLifeDays: 30,
  pbqWeight: 3,
  coverageTarget: 0.6,
  cardWeight: 0.2,
  cardTargetRetention: 0.9,
  bandZ: 1.645,
  mediumEvidence: 5,
  highEvidence: 15,
})

export type Confidence = 'low' | 'medium' | 'high'

/** A plausible range for a mastery figure, both ends 0..1. */
export interface Band {
  low: number
  high: number
}

/** A domain from the objectives file with its exam weight; content `Domain`s fit. */
export interface WeightedDomainRef {
  id: string
  /** Exam percentage. */
  weight: number
  objectives: readonly { id: string }[]
}

/** A question, PBQ or card: only its ID and objective matter here. */
export interface ObjectiveItemRef {
  id: string
  objective: string
}

/** A stored card record; the store's `CardProgress` fits. */
export interface CardProgressLike {
  id: string
  fsrs: unknown
}

export interface ReadinessInput {
  /**
   * The objectives file's domains (`content.objectives?.domains`). Null or
   * omitted: domains are derived from the content's objective IDs and
   * weighted equally.
   */
  domains?: readonly WeightedDomainRef[] | null
  questions: readonly ObjectiveItemRef[]
  questionProgress: Iterable<ProgressLike>
  pbqs?: readonly ObjectiveItemRef[]
  pbqProgress?: Iterable<PbqProgressLike>
  cards?: readonly ObjectiveItemRef[]
  cardProgress?: Iterable<CardProgressLike>
  /** Epoch ms to measure ages and card retrievability from. */
  now: number
  /** Overrides for `READINESS_PARAMS`. */
  params?: Partial<ReadinessParams>
}

/** The parts of a mastery figure shared by objectives, domains and overall. */
export interface ReadinessFigure {
  /** Estimated mastery, 0..1. */
  mastery: number
  /** Heuristic plausible range around `mastery`; narrows as evidence grows. */
  band: Band
  confidence: Confidence
  /**
   * Fresh evidence: attempts counted (latest `recentAttempts` per item),
   * each scaled by its freshness, PBQ attempts by `pbqWeight` too. For a
   * domain or overall, the sum over its objectives.
   */
  evidence: number
}

export interface ObjectiveReadiness extends ReadinessFigure {
  id: string
  domain: string
  /** Questions and PBQs, pooled. */
  practice: {
    /** Recency-weighted score over counted attempts, 0..1, or null with none. */
    accuracy: number | null
    /** Fresh coverage, 0..1 (items weighted by `pbqWeight`, attempts by freshness). */
    coverage: number
    /** `min(1, coverage / coverageTarget)`. */
    coverageFactor: number
    /** `accuracy * coverageFactor`, or 0 with no attempts. */
    score: number
  }
  questions: { total: number; seen: number }
  pbqs: { total: number; attempted: number }
  cards: {
    total: number
    reviewed: number
    /** Mean retrievability over all the objective's cards (unreviewed count 0), or null with no cards. */
    retrievability: number | null
    /** `min(1, retrievability / cardTargetRetention)`, or null with no cards. */
    retention: number | null
  }
  /** Epoch ms of the latest question or PBQ attempt, or null. */
  lastPracticeAt: number | null
}

export interface DomainReadiness extends ReadinessFigure {
  id: string
  /** Exam percentage from the objectives file (1 each when derived); negative or non-finite counts as 0. */
  weight: number
  /** `weight` as a share of all domain weights, 0..1. */
  share: number
  /** Objective IDs in the domain, in order. */
  objectives: string[]
}

export interface Readiness {
  overall: ReadinessFigure
  /** Domains in objectives-file order (or natural ID order when derived). */
  byDomain: Map<string, DomainReadiness>
  /** Every objective, in domain order. */
  byObjective: Map<string, ObjectiveReadiness>
  /** The constants used, after overrides. */
  params: ReadinessParams
}

type ParamRule = (v: number, p: ReadinessParams) => boolean

const finite = (v: number) => Number.isFinite(v)
const PARAM_RULES: Record<keyof ReadinessParams, [ParamRule, string]> = {
  recentAttempts: [(v) => Number.isSafeInteger(v) && v >= 1, 'an integer >= 1'],
  recencyRatio: [(v) => finite(v) && v > 0 && v <= 1, 'in (0, 1]'],
  graceDays: [(v) => finite(v) && v >= 0, '>= 0'],
  halfLifeDays: [(v) => finite(v) && v > 0, '> 0'],
  pbqWeight: [(v) => finite(v) && v > 0, '> 0'],
  coverageTarget: [(v) => finite(v) && v > 0 && v <= 1, 'in (0, 1]'],
  cardWeight: [(v) => finite(v) && v >= 0 && v <= 1, 'in [0, 1]'],
  cardTargetRetention: [(v) => finite(v) && v > 0 && v <= 1, 'in (0, 1]'],
  bandZ: [(v) => finite(v) && v >= 0, '>= 0'],
  mediumEvidence: [(v) => finite(v) && v >= 0, '>= 0'],
  highEvidence: [(v, p) => finite(v) && v >= p.mediumEvidence, '>= mediumEvidence'],
}

/**
 * `READINESS_PARAMS` with `overrides` applied. Keys that are undefined (or
 * not parameters) are ignored; a value out of range throws a `RangeError`
 * naming the parameter, since a bad constant is a code error.
 */
export function resolveReadinessParams(overrides?: Partial<ReadinessParams>): ReadinessParams {
  const params: ReadinessParams = { ...READINESS_PARAMS }
  const keys = Object.keys(READINESS_PARAMS) as (keyof ReadinessParams)[]
  for (const key of keys) {
    const v = overrides?.[key]
    if (v !== undefined) params[key] = v
  }
  for (const key of keys) {
    const [ok, range] = PARAM_RULES[key]
    const v = params[key]
    if (typeof v !== 'number' || !ok(v, params)) {
      throw new RangeError(`Readiness parameter ${key} must be ${range} (got ${String(v)})`)
    }
  }
  return params
}

/** Weight (0..1] of something `ageMs` old: 1 within the grace period, then halving every `halfLifeDays`. */
export function freshness(ageMs: number, params: ReadinessParams = READINESS_PARAMS): number {
  const days = Math.max(0, ageMs) / DAY_MS
  if (days <= params.graceDays) return 1
  if (params.halfLifeDays <= 0) return 0
  return 0.5 ** ((days - params.graceDays) / params.halfLifeDays)
}

/** Half-width of the band for a given amount of evidence. */
export function bandHalfWidth(
  evidence: number,
  params: ReadinessParams = READINESS_PARAMS,
): number {
  return Math.min(1, (params.bandZ * 0.5) / Math.sqrt(Math.max(0, evidence) + 1))
}

/** Confidence label for an objective's evidence. */
export function confidenceFor(
  evidence: number,
  params: ReadinessParams = READINESS_PARAMS,
): Confidence {
  if (evidence >= params.highEvidence) return 'high'
  if (evidence >= params.mediumEvidence) return 'medium'
  return 'low'
}

/**
 * Confidence label for a group's (weighted mean) half-width: the label an
 * objective would get with the same band width.
 */
function confidenceForHalfWidth(halfWidth: number, params: ReadinessParams): Confidence {
  const eps = 1e-9
  if (halfWidth <= bandHalfWidth(params.highEvidence, params) + eps) return 'high'
  if (halfWidth <= bandHalfWidth(params.mediumEvidence, params) + eps) return 'medium'
  return 'low'
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

const bandAround = (mastery: number, halfWidth: number): Band => ({
  low: clamp01(mastery - halfWidth),
  high: clamp01(mastery + halfWidth),
})

/** One attempt reduced to what the model needs. */
interface Scored {
  at: number
  /** 0..1 */
  score: number
}

/**
 * A PBQ attempt as a fraction, or null if it can't be scored (non-finite
 * fields or no possible points); clamped to 0..1.
 */
const pbqFraction = (a: PbqAttemptLike): number | null =>
  Number.isFinite(a.earned) && Number.isFinite(a.possible) && a.possible > 0
    ? clamp01(a.earned / a.possible)
    : null

/** Running totals for one objective's practice (questions and PBQs pooled). */
interface PracticeTally {
  weighted: number
  weightedScore: number
  evidence: number
  coverageNum: number
  coverageDen: number
  last: number | null
}

/** The latest `n` attempts, oldest first; sorted by time, so input order doesn't matter. */
function latest(history: readonly Scored[], n: number): Scored[] {
  if (n <= 0) return []
  return history.slice().sort(byTime).slice(-n)
}

/** Oldest first; NaN-safe (callers drop non-finite times, but a bad comparator corrupts the whole sort). */
const byTime = (a: Scored, b: Scored) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)

function addItem(
  t: PracticeTally,
  history: readonly Scored[] | undefined,
  itemWeight: number,
  now: number,
  params: ReadinessParams,
): boolean {
  t.coverageDen += itemWeight
  if (!history || history.length === 0) return false
  // Latest `recentAttempts`, oldest first (sorted by time, so input order doesn't matter).
  const recent = latest(history, params.recentAttempts)
  if (recent.length === 0) return false
  const newest = recent[recent.length - 1]
  t.coverageNum += itemWeight * freshness(now - newest.at, params)
  if (t.last === null || newest.at > t.last) t.last = newest.at
  for (let i = 0; i < recent.length; i++) {
    const a = recent[i]
    const rank = recent.length - 1 - i
    const fresh = freshness(now - a.at, params) * itemWeight
    const w = params.recencyRatio ** rank * fresh
    t.weighted += w
    t.weightedScore += w * a.score
    t.evidence += fresh
  }
  return true
}

/** Readiness per objective, per domain and overall. See the module comment and `docs/readiness.md`. */
export function buildReadiness(input: ReadinessInput): Readiness {
  const params = resolveReadinessParams(input.params)
  const { now } = input
  if (!Number.isFinite(now)) throw new RangeError('now must be a finite epoch ms')
  const questions = input.questions
  const pbqs = input.pbqs ?? []
  const cards = input.cards ?? []

  // Domains and objectives: the objectives file, else derived from content.
  const domains = input.domains ?? deriveDomains([...questions, ...pbqs, ...cards])
  // validate:content rejects an objective listed twice, so each maps to one domain.
  const objectiveDomain = new Map<string, string>()
  for (const d of domains) for (const o of d.objectives) objectiveDomain.set(o.id, d.id)

  // Attempt histories by item ID. Synced data is only checked to be JSON, so
  // attempts that can't be dated or scored are skipped rather than poisoning
  // every sum with NaN.
  const qHistory = new Map<string, Scored[]>()
  for (const r of input.questionProgress) {
    const scored: Scored[] = []
    for (const a of r.attempts) {
      if (Number.isFinite(a.at)) scored.push({ at: a.at, score: a.correct === true ? 1 : 0 })
    }
    qHistory.set(r.id, scored)
  }
  const pHistory = new Map<string, Scored[]>()
  for (const r of input.pbqProgress ?? []) {
    const scored: Scored[] = []
    for (const a of r.attempts) {
      const score = pbqFraction(a)
      if (Number.isFinite(a.at) && score !== null) scored.push({ at: a.at, score })
    }
    pHistory.set(r.id, scored)
  }
  const cardR = new Map<string, number>()
  for (const r of input.cardProgress ?? []) {
    const s = parseReviewedState(r.fsrs)
    if (!s) continue
    const r0 = retrievability(s, Math.max(now, s.lastReview ?? 0))
    // A degenerate synced state (e.g. stability 0) must not turn everything into NaN.
    cardR.set(r.id, Number.isFinite(r0) ? clamp01(r0) : 0)
  }

  // Tally per objective.
  const tallies = new Map<string, PracticeTally>()
  const counts = new Map<
    string,
    { q: number; qSeen: number; p: number; pSeen: number; c: number; cSeen: number; rSum: number }
  >()
  for (const id of objectiveDomain.keys()) {
    tallies.set(id, {
      weighted: 0,
      weightedScore: 0,
      evidence: 0,
      coverageNum: 0,
      coverageDen: 0,
      last: null,
    })
    counts.set(id, { q: 0, qSeen: 0, p: 0, pSeen: 0, c: 0, cSeen: 0, rSum: 0 })
  }
  for (const q of questions) {
    const t = tallies.get(q.objective)
    const c = counts.get(q.objective)
    if (!t || !c) continue // objective not in the objectives file
    c.q++
    if (addItem(t, qHistory.get(q.id), 1, now, params)) c.qSeen++
  }
  for (const p of pbqs) {
    const t = tallies.get(p.objective)
    const c = counts.get(p.objective)
    if (!t || !c) continue
    c.p++
    if (addItem(t, pHistory.get(p.id), params.pbqWeight, now, params)) c.pSeen++
  }
  for (const card of cards) {
    const c = counts.get(card.objective)
    if (!c) continue
    c.c++
    const r = cardR.get(card.id)
    if (r !== undefined) {
      c.cSeen++
      c.rSum += r
    }
  }

  const byObjective = new Map<string, ObjectiveReadiness>()
  for (const [id, domain] of objectiveDomain) {
    const t = tallies.get(id)!
    const c = counts.get(id)!
    const accuracy = t.weighted > 0 ? t.weightedScore / t.weighted : null
    const coverage = t.coverageDen > 0 ? t.coverageNum / t.coverageDen : 0
    const coverageFactor =
      params.coverageTarget > 0 ? Math.min(1, coverage / params.coverageTarget) : 1
    const practice = accuracy === null ? 0 : accuracy * coverageFactor
    const meanR = c.c > 0 ? c.rSum / c.c : null
    const retention =
      meanR === null
        ? null
        : params.cardTargetRetention > 0
          ? Math.min(1, meanR / params.cardTargetRetention)
          : 1
    const mastery = clamp01(
      retention === null
        ? practice
        : (1 - params.cardWeight) * practice + params.cardWeight * retention,
    )
    const halfWidth = bandHalfWidth(t.evidence, params)
    byObjective.set(id, {
      id,
      domain,
      mastery,
      band: bandAround(mastery, halfWidth),
      confidence: confidenceFor(t.evidence, params),
      evidence: t.evidence,
      practice: { accuracy, coverage, coverageFactor, score: practice },
      questions: { total: c.q, seen: c.qSeen },
      pbqs: { total: c.p, attempted: c.pSeen },
      cards: { total: c.c, reviewed: c.cSeen, retrievability: meanR, retention },
      lastPracticeAt: t.last,
    })
  }

  // Domains: plain mean of their objectives. Overall: domains by exam weight.
  // A negative or non-finite weight counts as 0, like the other guards on synced or hand-edited data.
  const weightOf = (d: WeightedDomainRef) => (Number.isFinite(d.weight) ? Math.max(0, d.weight) : 0)
  const totalWeight = domains.reduce((sum, d) => sum + weightOf(d), 0)
  const byDomain = new Map<string, DomainReadiness>()
  let overallMastery = 0
  let overallHalf = 0
  let overallEvidence = 0
  for (const d of domains) {
    const members = d.objectives.map((o) => byObjective.get(o.id)!)
    const n = members.length
    const mastery = n === 0 ? 0 : members.reduce((s, o) => s + o.mastery, 0) / n
    const half =
      n === 0
        ? bandHalfWidth(0, params)
        : members.reduce((s, o) => s + bandHalfWidth(o.evidence, params), 0) / n
    const evidence = members.reduce((s, o) => s + o.evidence, 0)
    const weight = weightOf(d)
    const share = totalWeight > 0 ? weight / totalWeight : 0
    byDomain.set(d.id, {
      id: d.id,
      weight,
      share,
      objectives: d.objectives.map((o) => o.id),
      mastery,
      band: bandAround(mastery, half),
      confidence: confidenceForHalfWidth(half, params),
      evidence,
    })
    overallMastery += share * mastery
    overallHalf += share * half
    overallEvidence += evidence
  }
  if (totalWeight === 0) overallHalf = bandHalfWidth(0, params)
  overallMastery = clamp01(overallMastery)

  return {
    overall: {
      mastery: overallMastery,
      band: bandAround(overallMastery, overallHalf),
      confidence: confidenceForHalfWidth(overallHalf, params),
      evidence: overallEvidence,
    },
    byDomain,
    byObjective,
    params,
  }
}

/** Domains from content objective IDs (`2.4` is in domain `2`), weighted equally. */
function deriveDomains(items: readonly ObjectiveItemRef[]): WeightedDomainRef[] {
  const byId = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })
  const objectives = [...new Set(items.map((i) => i.objective))].sort(byId)
  const domains = new Map<string, { id: string }[]>()
  for (const o of objectives) {
    const d = domainOf(o)
    const list = domains.get(d)
    if (list) list.push({ id: o })
    else domains.set(d, [{ id: o }])
  }
  return [...domains.keys()]
    .sort(byId)
    .map((id) => ({ id, weight: 1, objectives: domains.get(id)! }))
}
