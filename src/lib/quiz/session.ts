/**
 * The quiz session as a pure state machine. Every transition returns a new
 * session and leaves the old one untouched, so it drops straight into
 * `useReducer` or `useState`.
 *
 *   answering --submit--> revealed --next--> answering (next question)
 *                                   \-next--> summary   (after the last one)
 *   any phase --finish--> summary (ending early; only answered questions count)
 *
 * A session with no questions (empty pool) starts in `summary`; check
 * `questions.length === 0` to show an empty state.
 *
 * Recording attempts is the caller's job: after `submit`, read
 * `currentResponse(session)` for the question ID and whether it was correct.
 */
import type { Question } from '../content/schema'
import type { ProgressLike } from './accuracy'
import { grade, type GradeResult } from './grade'
import { presentQuestion, type SessionQuestion } from './present'
import { createRng, type Rng } from './random'
import { domainOf, selectQuestions, type DomainWeight, type QuizFilter } from './select'

export type QuizPhase = 'answering' | 'revealed' | 'summary'

export interface QuizResponse {
  /** Original question ID, for recording the attempt. */
  questionId: string
  result: GradeResult
}

export interface QuizSession {
  filter: QuizFilter
  /** Questions that matched the filter, before trimming to the session length. */
  poolSize: number
  /** Session questions in order, with options shuffled. */
  questions: SessionQuestion[]
  /** Index of the current question. */
  index: number
  phase: QuizPhase
  /** `responses[i]` answers `questions[i]`; its length is how many were answered. */
  responses: QuizResponse[]
}

export interface BuildSessionOptions {
  questions: readonly Question[]
  filter: QuizFilter
  /** Most questions in the session; see `SESSION_LENGTHS`. */
  length: number
  /** Attempt history; the store's `QuestionProgress` records fit. */
  progress?: Iterable<ProgressLike>
  /** Exam weights (`objectives.json` domains) for `all` and `unseen`. */
  domains?: readonly DomainWeight[]
  /** An `Rng` or a seed. Defaults to `Math.random`. */
  rng?: Rng | number | string
}

/** Thrown when a transition is called in a phase that doesn't allow it. */
export class QuizStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QuizStateError'
  }
}

/** Pick questions for the filter, shuffle question and option order, start answering. */
export function buildSession(options: BuildSessionOptions): QuizSession {
  const rng =
    typeof options.rng === 'function'
      ? options.rng
      : options.rng === undefined
        ? Math.random
        : createRng(options.rng)
  const { questions, poolSize } = selectQuestions({ ...options, rng })
  return {
    filter: options.filter,
    poolSize,
    questions: questions.map((q) => presentQuestion(q, rng)),
    index: 0,
    phase: questions.length === 0 ? 'summary' : 'answering',
    responses: [],
  }
}

/** The question being answered or revealed, or undefined in `summary`. */
export function currentQuestion(session: QuizSession): SessionQuestion | undefined {
  return session.phase === 'summary' ? undefined : session.questions[session.index]
}

/** The response to the current question, once it has been submitted. */
export function currentResponse(session: QuizSession): QuizResponse | undefined {
  return session.phase === 'revealed' ? session.responses[session.index] : undefined
}

/**
 * Grade the current question and reveal it. Indexes are display positions.
 * An empty selection is rejected rather than scored, so an accidental submit
 * isn't recorded as a wrong answer.
 */
export function submit(session: QuizSession, selectedIndexes: Iterable<number>): QuizSession {
  if (session.phase !== 'answering') {
    throw new QuizStateError(`can't submit in phase "${session.phase}"`)
  }
  const question = session.questions[session.index]
  const result = grade(question, selectedIndexes)
  if (result.selected.length === 0) {
    throw new QuizStateError('select at least one option before submitting')
  }
  return {
    ...session,
    phase: 'revealed',
    responses: [...session.responses, { questionId: question.id, result }],
  }
}

/** Move on from a revealed question: to the next one, or to the summary after the last. */
export function next(session: QuizSession): QuizSession {
  if (session.phase !== 'revealed') {
    throw new QuizStateError(`can't move on in phase "${session.phase}"`)
  }
  if (session.index + 1 >= session.questions.length) return { ...session, phase: 'summary' }
  return { ...session, index: session.index + 1, phase: 'answering' }
}

/** End the session now. Unanswered questions are left out of the summary. */
export function finish(session: QuizSession): QuizSession {
  return session.phase === 'summary' ? session : { ...session, phase: 'summary' }
}

export interface Tally {
  /** Objective or domain ID. */
  id: string
  correct: number
  total: number
}

export interface QuizSummary {
  /** Questions in the session. */
  questionCount: number
  /** Questions answered; less than `questionCount` if the session ended early. */
  answered: number
  correct: number
  /** `correct / answered` as a whole percentage; 0 when nothing was answered. */
  percent: number
  /** Per objective, in objective order. Only objectives with answered questions. */
  byObjective: Tally[]
  /** Per domain, in domain order. */
  byDomain: Tally[]
  /** IDs of questions answered wrongly, in session order (for "retry missed"). */
  missed: string[]
}

/** Score so far. Callable in any phase; normally shown in `summary`. */
export function summarize(session: QuizSession): QuizSummary {
  const byObjective = new Map<string, Tally>()
  const byDomain = new Map<string, Tally>()
  const bump = (map: Map<string, Tally>, id: string, correct: boolean) => {
    const t = map.get(id) ?? { id, correct: 0, total: 0 }
    t.total++
    if (correct) t.correct++
    map.set(id, t)
  }
  const missed: string[] = []
  let correct = 0
  session.responses.forEach((r, i) => {
    const objective = session.questions[i].objective
    const ok = r.result.correct
    bump(byObjective, objective, ok)
    bump(byDomain, domainOf(objective), ok)
    if (ok) correct++
    else missed.push(r.questionId)
  })
  const answered = session.responses.length
  const order = (a: Tally, b: Tally) => a.id.localeCompare(b.id, 'en', { numeric: true })
  return {
    questionCount: session.questions.length,
    answered,
    correct,
    percent: answered === 0 ? 0 : Math.round((correct / answered) * 100),
    byObjective: [...byObjective.values()].sort(order),
    byDomain: [...byDomain.values()].sort(order),
    missed,
  }
}
