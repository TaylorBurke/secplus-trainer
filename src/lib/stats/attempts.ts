/**
 * Question attempt stats per question, objective, domain and overall, for the
 * Objectives page (#22), the home dashboard (#21) and readiness (#20).
 *
 * Pure: content and progress are passed in, nothing here imports the store or
 * React. The store's `QuestionProgress` records fit `ProgressLike`.
 *
 * Each figure:
 * - `attempts` / `correct`: stored attempts. The store keeps the latest
 *   `QUESTION_ATTEMPT_CAP` per question, so this is a count of recent history,
 *   not a lifetime total.
 * - `accuracy`: `correct / attempts`, or null with no attempts.
 * - `recentAccuracy`: the latest `RECENT_ATTEMPTS` of each question, pooled
 *   across the group (see `quiz/accuracy.ts`, which the `weak` filter uses
 *   too), or null with no attempts.
 * - `questions`: questions in the content for the group; `seen`: how many of
 *   them have at least one attempt; `coverage`: `seen / questions`, 0 when the
 *   group has no questions.
 *
 * Progress for question IDs that aren't in the content (a removed question)
 * is ignored.
 */
import {
  indexProgress,
  objectiveAccuracy,
  recentAccuracy,
  type AttemptLike,
  type ProgressLike,
} from '../quiz/accuracy'
import { domainOf } from '../quiz/select'

/** The fields of a question the stats need; content `Question`s fit. */
export interface QuestionRef {
  id: string
  objective: string
}

/** The objectives file's domain list, trimmed to what the stats need. */
export interface DomainRef {
  id: string
  objectives: readonly { id: string }[]
}

export interface AttemptStats {
  /** Stored attempts (at most `QUESTION_ATTEMPT_CAP` per question). */
  attempts: number
  correct: number
  /** `correct / attempts`, or null with no attempts. */
  accuracy: number | null
  /** Accuracy over each question's latest `RECENT_ATTEMPTS`, or null with no attempts. */
  recentAccuracy: number | null
  /** Epoch ms of the latest attempt, or null with no attempts. */
  lastAttemptAt: number | null
}

export interface QuestionStats extends AttemptStats {
  id: string
  objective: string
}

export interface GroupStats extends AttemptStats {
  /** Objective ID (`2.4`), domain ID (`2`), or `''` for overall. */
  id: string
  /** Questions in the content for this group. */
  questions: number
  /** Questions with at least one attempt. */
  seen: number
  /** `seen / questions`, from 0 to 1; 0 when the group has no questions. */
  coverage: number
}

export interface ObjectiveStats extends GroupStats {
  domain: string
}

export interface DomainStats extends GroupStats {
  /** Objective IDs in the domain, in order. */
  objectives: string[]
}

export interface QuizStats {
  /** Every question in the content, in content order. */
  byQuestion: Map<string, QuestionStats>
  /**
   * Every objective: those in `domains` first, in that order (including any
   * with no questions), then any other objective that has questions.
   */
  byObjective: Map<string, ObjectiveStats>
  /** Every domain, in the same order as the objectives. */
  byDomain: Map<string, DomainStats>
  /** All questions together; `id` is `''`. */
  overall: GroupStats
}

export interface StatsInput {
  questions: readonly QuestionRef[]
  /** Attempt history; the store's `QuestionProgress` records fit. */
  progress: Iterable<ProgressLike>
  /**
   * The objectives file's domains (`content.objectives?.domains`), so every
   * objective is listed even before it has questions. Null or omitted means
   * only objectives that have questions, in natural ID order.
   */
  domains?: readonly DomainRef[] | null
}

/** Stats for one question from its attempt history. */
export function questionStats(
  question: QuestionRef,
  attempts: readonly AttemptLike[] | undefined,
): QuestionStats {
  return { id: question.id, objective: question.objective, ...tally(attempts ?? []) }
}

/** Stats for every question, objective and domain. See the module comment for each figure. */
export function buildStats({ questions, progress, domains }: StatsInput): QuizStats {
  const index = indexProgress(progress)

  const byQuestion = new Map<string, QuestionStats>()
  for (const q of questions) byQuestion.set(q.id, questionStats(q, index.get(q.id)))

  // Objective and domain order: the objectives file first, then the rest.
  const objectiveDomain = new Map<string, string>()
  for (const d of domains ?? []) {
    for (const o of d.objectives) objectiveDomain.set(o.id, d.id)
  }
  const extra = [...new Set(questions.map((q) => q.objective))]
    .filter((o) => !objectiveDomain.has(o))
    .sort(compareIds)
  for (const o of extra) objectiveDomain.set(o, domainOf(o))

  const domainObjectives = new Map<string, string[]>()
  for (const d of domains ?? []) domainObjectives.set(d.id, [])
  for (const [o, d] of objectiveDomain) {
    const list = domainObjectives.get(d)
    if (list) list.push(o)
    else domainObjectives.set(d, [o])
  }

  const recentByObjective = objectiveAccuracy(questions, index)
  const recentByDomain = objectiveAccuracy(
    questions.map((q) => ({ id: q.id, objective: objectiveDomain.get(q.objective)! })),
    index,
  )

  const members = new Map<string, QuestionStats[]>()
  for (const stats of byQuestion.values()) {
    const list = members.get(stats.objective)
    if (list) list.push(stats)
    else members.set(stats.objective, [stats])
  }

  const byObjective = new Map<string, ObjectiveStats>()
  for (const [id, domain] of objectiveDomain) {
    const group = rollup(id, members.get(id) ?? [], recentByObjective.get(id))
    byObjective.set(id, { ...group, domain })
  }

  const byDomain = new Map<string, DomainStats>()
  for (const [id, objectives] of domainObjectives) {
    const group = rollup(
      id,
      objectives.flatMap((o) => members.get(o) ?? []),
      recentByDomain.get(id),
    )
    byDomain.set(id, { ...group, objectives })
  }

  const recentOverall = objectiveAccuracy(
    questions.map((q) => ({ id: q.id, objective: '' })),
    index,
  ).get('')
  const overall = rollup('', [...byQuestion.values()], recentOverall)

  return { byQuestion, byObjective, byDomain, overall }
}

function tally(attempts: readonly AttemptLike[]): AttemptStats {
  let correct = 0
  let last: number | null = null
  for (const a of attempts) {
    if (a.correct) correct++
    if (last === null || a.at > last) last = a.at
  }
  return {
    attempts: attempts.length,
    correct,
    accuracy: attempts.length === 0 ? null : correct / attempts.length,
    recentAccuracy: recentAccuracy(attempts),
    lastAttemptAt: last,
  }
}

function rollup(id: string, members: readonly QuestionStats[], recent: number | undefined) {
  let attempts = 0
  let correct = 0
  let seen = 0
  let last: number | null = null
  for (const m of members) {
    attempts += m.attempts
    correct += m.correct
    if (m.attempts > 0) seen++
    if (m.lastAttemptAt !== null && (last === null || m.lastAttemptAt > last)) {
      last = m.lastAttemptAt
    }
  }
  return {
    id,
    attempts,
    correct,
    accuracy: attempts === 0 ? null : correct / attempts,
    recentAccuracy: recent ?? null,
    lastAttemptAt: last,
    questions: members.length,
    seen,
    coverage: members.length === 0 ? 0 : seen / members.length,
  } satisfies GroupStats
}

/** Natural order for IDs, so `4.10` sorts after `4.9`. */
function compareIds(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}
