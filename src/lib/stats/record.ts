/**
 * Recording quiz answers in the progress store. The quiz UI (#8) calls
 * `recordAnswer` once per submitted answer:
 *
 *   const revealed = submit(session, selected)
 *   setSession(revealed)
 *   await recordAnswer(store, currentResponse(revealed)!)
 */
import type { ProgressStore } from '../store/progressStore'
import type { QuestionProgress } from '../store/types'

/** A submitted answer; the quiz engine's `QuizResponse` fits. */
export interface AnswerLike {
  questionId: string
  result: { correct: boolean }
}

export interface RecordAnswerOptions {
  /** Epoch ms of the answer; defaults to now. */
  now?: number
}

/**
 * Appends the attempt to the question's history and adds one to today's
 * `questions` activity, in one store transaction: a failure writes neither,
 * so a retry is safe. Stats read from the store (`buildStats`,
 * `useQuizStats`) reflect it as soon as this resolves.
 */
export function recordAnswer(
  store: ProgressStore,
  answer: AnswerLike,
  opts: RecordAnswerOptions = {},
): Promise<QuestionProgress> {
  return store.answerQuestion(answer.questionId, {
    correct: answer.result.correct,
    at: opts.now,
  })
}
