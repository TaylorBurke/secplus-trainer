import type { ObjectiveReadiness } from '../readiness'

export const QUESTION_TARGET_FLOOR = 10
export const QUESTION_TARGET_CAP = 50

/** A question's attempt history; the store's `QuestionProgress` fits. */
export interface PoolProgress {
  id: string
  attempts: readonly { at: number; correct: boolean }[]
}

/** Questions still worth practising: unseen, plus those last answered wrongly. */
export function questionPool(
  questionIds: readonly string[],
  progress: Iterable<PoolProgress>,
): number {
  const latest = new Map<string, boolean>()
  for (const p of progress) {
    let last: { at: number; correct: boolean } | undefined
    for (const a of p.attempts) if (!last || a.at >= last.at) last = a
    if (last) latest.set(p.id, last.correct)
  }
  return questionIds.filter((id) => latest.get(id) !== true).length
}

/**
 * Daily question target to get through `pool` questions before the exam:
 * the pool spread over `daysLeft` days (the exam day itself is not counted;
 * `daysLeft` of 0 or 1 both mean one day), with a floor of 10 and a cap of 50.
 * Past or missing dates use one day.
 */
export function questionTarget(pool: number, daysLeft: number): number {
  const days = Number.isFinite(daysLeft) ? Math.max(1, daysLeft) : 1
  const raw = Math.ceil(Math.max(0, pool) / days)
  return Math.min(QUESTION_TARGET_CAP, Math.max(QUESTION_TARGET_FLOOR, raw))
}

export interface WeakObjective {
  id: string
  mastery: number
}

const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

/**
 * The `n` objectives with the lowest estimated mastery, among those that have
 * questions to practise (lowest first; ties by objective ID).
 */
export function weakestObjectives(
  objectives: Iterable<Pick<ObjectiveReadiness, 'id' | 'mastery' | 'questions'>>,
  n = 3,
): WeakObjective[] {
  return [...objectives]
    .filter((o) => o.questions.total > 0)
    .sort((a, b) => a.mastery - b.mastery || natural(a.id, b.id))
    .slice(0, n)
    .map((o) => ({ id: o.id, mastery: o.mastery }))
}
