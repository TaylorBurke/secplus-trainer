/**
 * Scoring for single- and multi-select questions.
 *
 * All or nothing: a question is correct only when the selected options are
 * exactly its answers. CompTIA doesn't publish how multi-select items are
 * scored, so this takes the conservative assumption that there is no partial
 * credit: practising against the stricter rule can't flatter you. Picking two
 * of three answers, or all answers plus a wrong one, scores 0. The per-option
 * outcomes below exist for feedback only. (The store records only
 * correct/incorrect per attempt, so partial credit couldn't be kept anyway.)
 *
 * Works on a `Question` or a `SessionQuestion`; indexes are positions in the
 * `options` array you pass.
 */
import type { Question } from '../content/schema'

/**
 * How one option ended up:
 * - `correct`: an answer, and selected
 * - `missed`: an answer, not selected
 * - `wrong`: not an answer, but selected
 * - `unselected`: not an answer, not selected
 */
export type OptionOutcome = 'correct' | 'missed' | 'wrong' | 'unselected'

export interface GradeResult {
  correct: boolean
  /** 1 or 0; there is no partial credit. */
  score: 0 | 1
  /** The selection, de-duplicated and sorted. */
  selected: number[]
  /** How many options the question wants ("Choose two" → 2). */
  required: number
  /** One outcome per option, in option order. */
  outcomes: OptionOutcome[]
}

/**
 * Grade a selection. Duplicates count once; an empty selection is wrong.
 * Throws `RangeError` for an index that isn't a valid option position, since
 * that is a bug in the caller rather than a wrong answer.
 */
export function grade(
  question: Pick<Question, 'options' | 'answers'>,
  selectedIndexes: Iterable<number>,
): GradeResult {
  const n = question.options.length
  const selected = [...new Set(selectedIndexes)].sort((a, b) => a - b)
  for (const i of selected) {
    if (!Number.isInteger(i) || i < 0 || i >= n) {
      throw new RangeError(`option index ${i} is out of range (${n} options)`)
    }
  }
  const answers = new Set(question.answers)
  const picked = new Set(selected)
  const outcomes = question.options.map((_, i): OptionOutcome => {
    if (answers.has(i)) return picked.has(i) ? 'correct' : 'missed'
    return picked.has(i) ? 'wrong' : 'unselected'
  })
  const correct =
    selected.length > 0 && outcomes.every((o) => o === 'correct' || o === 'unselected')
  return { correct, score: correct ? 1 : 0, selected, required: answers.size, outcomes }
}
