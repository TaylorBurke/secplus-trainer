/** Test helpers for the quiz engine. Not exported from index.ts. */
import type { Question } from '../content/schema'
import type { ProgressLike } from './accuracy'

/** A minimal valid question. `n` is the number within the objective. */
export function makeQuestion(
  objective: string,
  n: number,
  overrides: Partial<Question> = {},
): Question {
  return {
    id: `q-${objective}-${String(n).padStart(3, '0')}`,
    objective,
    stem: `Stem ${objective} #${n}`,
    options: ['A', 'B', 'C', 'D'],
    answers: [0],
    explanations: ['why A', 'why B', 'why C', 'why D'],
    difficulty: 1,
    ...overrides,
  }
}

/** `count` questions in each listed objective. */
export function makeBank(objectives: Record<string, number>): Question[] {
  return Object.entries(objectives).flatMap(([objective, count]) =>
    Array.from({ length: count }, (_, i) => makeQuestion(objective, i + 1)),
  )
}

/** Progress for one question from a string of results, oldest first: `'xx.'` = wrong, wrong, right. */
export function history(id: string, results: string, start = 1_000): ProgressLike {
  return {
    id,
    attempts: [...results].map((c, i) => ({ at: start + i, correct: c === '.' })),
  }
}

/** The SY0-701 domain weights. */
export const EXAM_WEIGHTS = [
  { id: '1', weight: 12 },
  { id: '2', weight: 22 },
  { id: '3', weight: 18 },
  { id: '4', weight: 28 },
  { id: '5', weight: 20 },
]
