/**
 * View model for the Objectives page (#22): joins the objectives file with
 * readiness, quiz stats and content counts, then sorts and filters it. Pure.
 */
import type { Confidence, Readiness } from '../readiness'
import type { QuizStats } from '../stats'

export interface ObjectiveInfo {
  id: string
  title: string
  topics: readonly string[]
}

export interface DomainInfo {
  id: string
  title: string
  weight: number
  objectives: readonly ObjectiveInfo[]
}

export interface ObjectiveRow {
  id: string
  title: string
  topics: readonly string[]
  /** Mastery 0..1. */
  mastery: number
  confidence: Confidence
  questionsTotal: number
  questionsSeen: number
  /** All-time share of attempts answered correctly, or null with no attempts. */
  accuracy: number | null
  cards: number
  pbqs: number
}

export interface DomainRow {
  id: string
  title: string
  weight: number
  mastery: number
  confidence: Confidence
  objectives: ObjectiveRow[]
}

export type SortMode = 'exam' | 'weakest' | 'coverage'
export type FilterMode = 'all' | 'unseen' | 'below60'

export const SORT_MODES: { id: SortMode; label: string }[] = [
  { id: 'exam', label: 'Exam order' },
  { id: 'weakest', label: 'Weakest first' },
  { id: 'coverage', label: 'Least covered first' },
]

export const FILTER_MODES: { id: FilterMode; label: string }[] = [
  { id: 'all', label: 'All objectives' },
  { id: 'unseen', label: 'Unseen (no questions answered)' },
  { id: 'below60', label: 'Mastery below 60%' },
]

export interface ViewInput {
  domains: readonly DomainInfo[]
  readiness: Readiness
  stats: QuizStats
  /** Cards per objective ID. */
  cardCounts: ReadonlyMap<string, number>
  /** PBQs per objective ID. */
  pbqCounts: ReadonlyMap<string, number>
}

export function countBy(items: readonly { objective: string }[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const i of items) counts.set(i.objective, (counts.get(i.objective) ?? 0) + 1)
  return counts
}

export function buildObjectiveRows({
  domains,
  readiness,
  stats,
  cardCounts,
  pbqCounts,
}: ViewInput): DomainRow[] {
  return domains.map((d) => {
    const dr = readiness.byDomain.get(d.id)
    return {
      id: d.id,
      title: d.title,
      weight: d.weight,
      mastery: dr?.mastery ?? 0,
      confidence: dr?.confidence ?? 'low',
      objectives: d.objectives.map((o) => {
        const r = readiness.byObjective.get(o.id)
        const s = stats.byObjective.get(o.id)
        return {
          id: o.id,
          title: o.title,
          topics: o.topics,
          mastery: r?.mastery ?? 0,
          confidence: r?.confidence ?? 'low',
          questionsTotal: s?.questions ?? 0,
          questionsSeen: s?.seen ?? 0,
          accuracy: s?.accuracy ?? null,
          cards: cardCounts.get(o.id) ?? 0,
          pbqs: pbqCounts.get(o.id) ?? 0,
        }
      }),
    }
  })
}

const byId = (a: { id: string }, b: { id: string }) =>
  a.id.localeCompare(b.id, undefined, { numeric: true })

const coverageOf = (o: ObjectiveRow) =>
  o.questionsTotal > 0 ? o.questionsSeen / o.questionsTotal : 0

function matches(o: ObjectiveRow, filter: FilterMode): boolean {
  if (filter === 'unseen') return o.questionsTotal > 0 && o.questionsSeen === 0
  if (filter === 'below60') return o.questionsTotal > 0 && o.mastery < 0.6
  return true
}

/**
 * Applies the filter (dropping domains left with no objectives) and the sort.
 * Sorting by weakness or coverage reorders objectives within a domain and the
 * domains themselves (by their own mastery, or the mean coverage of the
 * objectives that remain); ties fall back to exam order.
 */
export function arrangeRows(
  rows: readonly DomainRow[],
  sort: SortMode,
  filter: FilterMode,
): DomainRow[] {
  const out = rows
    .map((d) => ({ ...d, objectives: d.objectives.filter((o) => matches(o, filter)) }))
    .filter((d) => d.objectives.length > 0)
  if (sort === 'exam') return out
  // Objectives with no questions have nothing to be weak at: they sort after the rest.
  const cmpObjective = (a: ObjectiveRow, b: ObjectiveRow) =>
    sort === 'weakest'
      ? Number(a.questionsTotal === 0) - Number(b.questionsTotal === 0) ||
        a.mastery - b.mastery ||
        byId(a, b)
      : coverageOf(a) - coverageOf(b) || byId(a, b)
  const domainKey = (d: DomainRow) =>
    sort === 'weakest'
      ? d.mastery
      : d.objectives.reduce((sum, o) => sum + coverageOf(o), 0) / d.objectives.length
  return out
    .map((d) => ({ ...d, objectives: [...d.objectives].sort(cmpObjective) }))
    .sort((a, b) => domainKey(a) - domainKey(b) || byId(a, b))
}
