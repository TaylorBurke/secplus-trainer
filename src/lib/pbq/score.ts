/**
 * Pure scorers for the four PBQ types. Each takes `(payload, solution,
 * response)` and returns `{earned, possible, items}`, one point per unit.
 *
 * Scorers never throw on a bad response: unknown IDs, missing keys, wrong
 * value types and keys inherited from `Object.prototype` all count as wrong
 * or unanswered. `possible` comes from the content, never from the response,
 * so a response can't inflate it.
 *
 * Rules by type:
 *
 * - **match** (#15): one point per item, distractors included. A real item
 *   scores when it is placed on its solution target. A distractor (solution
 *   `null`) scores when it is left in the pool. A submission that places no
 *   item on any target scores 0: leaving everything in the pool is not an
 *   answer, so it can't collect the distractor points for free. A placement
 *   on a target ID that isn't in the payload counts as left in the pool.
 * - **ordering** (#16): one point per position in the solution, scored when
 *   the response has the solution's item at that position. `possible` is the
 *   solution length (`pick` in the subset variant). Response entries past
 *   that length are ignored, so a full-length list in the subset variant is
 *   judged on its first `pick` entries.
 * - **log-analysis** (#17): one point per question. `single` and `dropdown`
 *   score on the exact option index. `multi` and `lines` score only when the
 *   set of chosen values equals the answer set exactly (order and repeats
 *   ignored): no credit for a partial selection.
 * - **config-fill** (#18): one point per blank, scored when the chosen value
 *   is one of the blank's accepted values (exact string match; values come
 *   from dropdowns, so case and spacing match the options).
 */
import { own } from '../content/schema'
import type {
  ConfigFillPbq,
  LogAnalysisPbq,
  MatchPbq,
  OrderingPbq,
  Pbq,
  PbqType,
} from '../content/schema'
import type {
  ConfigFillResponse,
  LogAnalysisResponse,
  MatchResponse,
  OrderingResponse,
  PbqOf,
  PbqResponse,
  PbqScore,
  ScoredItem,
} from './types'

export const NO_ANSWER = 'No answer'
export const NOT_PLACED = 'Not placed'
export const DISTRACTOR = 'None (fits nowhere)'

/** `obj[key]` for a response object that may be missing or malformed. */
function lookup(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return undefined
  return own(obj as Record<string, unknown>, key)
}

function total(items: ScoredItem[]): PbqScore {
  return { earned: items.filter((i) => i.correct).length, possible: items.length, items }
}

// --- match -----------------------------------------------------------------

export function scoreMatch(
  payload: MatchPbq['payload'],
  solution: MatchPbq['solution'],
  response: MatchResponse | undefined,
): PbqScore {
  const targetLabel = new Map(payload.targets.map((t) => [t.id, t.label]))
  const placements = lookup(response, 'placements')
  const placed = (itemId: string): string | null => {
    const v = lookup(placements, itemId)
    return typeof v === 'string' && targetLabel.has(v) ? v : null
  }
  const anyPlaced = payload.items.some((i) => placed(i.id) !== null)
  return total(
    payload.items.map((item) => {
      const want = own(solution.placements, item.id) ?? null
      const got = placed(item.id)
      return {
        id: item.id,
        label: item.label,
        correct: anyPlaced && got === want,
        // With nothing placed, "Not placed" would read as the right answer for a distractor.
        response: !anyPlaced ? NO_ANSWER : got === null ? NOT_PLACED : targetLabel.get(got)!,
        expected: want === null ? DISTRACTOR : (targetLabel.get(want) ?? want),
      }
    }),
  )
}

// --- ordering --------------------------------------------------------------

export function scoreOrdering(
  payload: OrderingPbq['payload'],
  solution: OrderingPbq['solution'],
  response: OrderingResponse | undefined,
): PbqScore {
  const label = new Map(payload.items.map((i) => [i.id, i.label]))
  const raw = lookup(response, 'order')
  const order = Array.isArray(raw) ? raw : []
  return total(
    solution.order.map((want, i) => {
      const got: unknown = order[i]
      const gotLabel = typeof got === 'string' ? label.get(got) : undefined
      return {
        id: `position-${i + 1}`,
        label: `Position ${i + 1}`,
        correct: got === want,
        response: gotLabel ?? NO_ANSWER,
        expected: label.get(want) ?? want,
      }
    }),
  )
}

// --- log-analysis ----------------------------------------------------------

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** Unique valid numbers in `v` (an array), sorted; undefined if `v` isn't a usable array. */
function numberSet(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length === 0 || !v.every(isIndex)) return undefined
  return [...new Set(v)].sort((a, b) => a - b)
}

const sameSet = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => x === b[i])

export function scoreLogAnalysis(
  payload: LogAnalysisPbq['payload'],
  solution: LogAnalysisPbq['solution'],
  response: LogAnalysisResponse | undefined,
): PbqScore {
  const answers = lookup(response, 'answers')
  return total(
    payload.questions.map((q) => {
      const want = own(solution.answers, q.id)
      const got = lookup(answers, q.id)
      const base = { id: q.id, label: q.prompt, explanation: q.explanation }
      if (q.kind === 'lines') {
        const wantSet = numberSet(want) ?? (isIndex(want) ? [want] : [])
        const gotSet = numberSet(got)
        const show = (s: readonly number[]) =>
          `${s.length === 1 ? 'Line' : 'Lines'} ${s.join(', ')}`
        return {
          ...base,
          correct: gotSet !== undefined && sameSet(gotSet, wantSet),
          response: gotSet ? show(gotSet) : NO_ANSWER,
          expected: show(wantSet),
        }
      }
      const option = (i: number) => q.options[i] ?? `Option ${i + 1}`
      const show = (s: readonly number[]) => s.map(option).join('; ')
      if (q.kind === 'multi') {
        const wantSet = numberSet(want) ?? (isIndex(want) ? [want] : [])
        const gotSet = numberSet(got)
        return {
          ...base,
          correct: gotSet !== undefined && sameSet(gotSet, wantSet),
          response: gotSet ? show(gotSet) : NO_ANSWER,
          expected: show(wantSet),
        }
      }
      // single and dropdown: one option index.
      const gotIndex = isIndex(got) && got < q.options.length ? got : undefined
      return {
        ...base,
        correct: gotIndex !== undefined && gotIndex === want,
        response: gotIndex === undefined ? NO_ANSWER : option(gotIndex),
        expected: isIndex(want) ? option(want) : show(numberSet(want) ?? []),
      }
    }),
  )
}

// --- config-fill -----------------------------------------------------------

export function scoreConfigFill(
  payload: ConfigFillPbq['payload'],
  solution: ConfigFillPbq['solution'],
  response: ConfigFillResponse | undefined,
): PbqScore {
  const chosen = lookup(response, 'blanks')
  const items: ScoredItem[] = []
  payload.rows.forEach((row, ri) => {
    row.cells.forEach((cell, ci) => {
      if (typeof cell === 'string') return
      const accepted = own(solution.blanks, cell.blank) ?? []
      const got = lookup(chosen, cell.blank)
      const value = typeof got === 'string' ? got : undefined
      const column = payload.columns[ci]?.label ?? `Column ${ci + 1}`
      items.push({
        id: cell.blank,
        label: `Row ${ri + 1}, ${column}`,
        correct: value !== undefined && accepted.includes(value),
        response: value ?? NO_ANSWER,
        expected: accepted.join(' or '),
      })
    })
  })
  return total(items)
}

// --- any type --------------------------------------------------------------

/** The scorer for each type, taking the whole PBQ. */
export const scorers: { [T in PbqType]: (pbq: PbqOf<T>, response: PbqResponse<T>) => PbqScore } = {
  match: (p, r) => scoreMatch(p.payload, p.solution, r),
  ordering: (p, r) => scoreOrdering(p.payload, p.solution, r),
  'log-analysis': (p, r) => scoreLogAnalysis(p.payload, p.solution, r),
  'config-fill': (p, r) => scoreConfigFill(p.payload, p.solution, r),
}

/** Scores any PBQ with its type's scorer. */
export function scorePbq<T extends PbqType>(pbq: PbqOf<T>, response: PbqResponse<T>): PbqScore
export function scorePbq(pbq: Pbq, response: unknown): PbqScore {
  const score = scorers[pbq.type] as (p: Pbq, r: unknown) => PbqScore
  return score(pbq, response)
}

/** `earned / possible` from 0 to 1, or 0 when nothing was possible. */
export function scoreFraction(s: { earned: number; possible: number }): number {
  return s.possible > 0 ? s.earned / s.possible : 0
}
