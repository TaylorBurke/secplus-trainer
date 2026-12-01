/**
 * Recent accuracy from attempt history, used by the `weak` and `unseen`
 * filters. Progress is passed in as plain data: the store's `QuestionProgress`
 * records fit `ProgressLike`, but nothing here imports the store.
 */

/** One answer to a question. The store's `QuestionAttempt` has this shape. */
export interface AttemptLike {
  /** Epoch ms when the answer was submitted. */
  at: number
  correct: boolean
}

/** Attempt history for one question. The store's `QuestionProgress` has this shape. */
export interface ProgressLike {
  /** Question ID. */
  id: string
  attempts: readonly AttemptLike[]
}

/** Attempt histories keyed by question ID. */
export type ProgressIndex = ReadonlyMap<string, readonly AttemptLike[]>

/** How many of a question's latest attempts count as "recent". */
export const RECENT_ATTEMPTS = 5

/** Index progress records by question ID. A later record for the same ID replaces an earlier one. */
export function indexProgress(records: Iterable<ProgressLike>): ProgressIndex {
  const index = new Map<string, readonly AttemptLike[]>()
  for (const r of records) index.set(r.id, r.attempts)
  return index
}

/** The latest `n` attempts, oldest first. Sorted by `at`, so input order doesn't matter. */
export function recentAttempts(
  attempts: readonly AttemptLike[],
  n: number = RECENT_ATTEMPTS,
): AttemptLike[] {
  if (n <= 0) return []
  return attempts
    .slice()
    .sort((a, b) => a.at - b.at)
    .slice(-n)
}

/** Share of recent attempts that were correct, or null if there are none. */
export function recentAccuracy(
  attempts: readonly AttemptLike[] | undefined,
  n: number = RECENT_ATTEMPTS,
): number | null {
  const recent = recentAttempts(attempts ?? [], n)
  if (recent.length === 0) return null
  return recent.filter((a) => a.correct).length / recent.length
}

/**
 * Accuracy per objective: the recent attempts of every question in the
 * objective, pooled. Objectives with no attempts are absent.
 */
export function objectiveAccuracy(
  questions: readonly { id: string; objective: string }[],
  progress: ProgressIndex,
  n: number = RECENT_ATTEMPTS,
): Map<string, number> {
  const tally = new Map<string, { correct: number; total: number }>()
  for (const q of questions) {
    const recent = recentAttempts(progress.get(q.id) ?? [], n)
    if (recent.length === 0) continue
    const t = tally.get(q.objective) ?? { correct: 0, total: 0 }
    t.total += recent.length
    t.correct += recent.filter((a) => a.correct).length
    tally.set(q.objective, t)
  }
  return new Map([...tally].map(([objective, t]) => [objective, t.correct / t.total]))
}
