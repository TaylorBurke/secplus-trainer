/**
 * Option shuffling. A `SessionQuestion` is a `Question` whose options,
 * explanations and answer indexes have been permuted together, so the UI and
 * `grade` work on display positions without knowing about the shuffle.
 */
import type { Question } from '../content/schema'
import { shuffle, type Rng } from './random'

export interface SessionQuestion extends Question {
  /** `optionOrder[displayIndex]` is the option's index in the original question. */
  optionOrder: number[]
}

/** True when the question has more than one correct option. */
export function isMultiSelect(question: Pick<Question, 'answers'>): boolean {
  return question.answers.length > 1
}

/** Shuffle a question's options, keeping explanations and answers aligned. */
export function presentQuestion(question: Question, rng: Rng): SessionQuestion {
  const order = shuffle(
    question.options.map((_, i) => i),
    rng,
  )
  return arrangeOptions(question, order)
}

/**
 * Reorder a question's options. `order[displayIndex]` is the original index;
 * it must be a permutation of the option indexes.
 */
export function arrangeOptions(question: Question, order: readonly number[]): SessionQuestion {
  const n = question.options.length
  if (order.length !== n || new Set(order).size !== n || order.some((i) => !(i >= 0 && i < n))) {
    throw new RangeError(
      `option order ${JSON.stringify(order)} is not a permutation of 0..${n - 1}`,
    )
  }
  const displayOf = new Map(order.map((original, display) => [original, display]))
  return {
    ...question,
    options: order.map((i) => question.options[i]),
    explanations: order.map((i) => question.explanations[i]),
    answers: question.answers.map((a) => displayOf.get(a) as number).sort((x, y) => x - y),
    optionOrder: order.slice(),
  }
}
