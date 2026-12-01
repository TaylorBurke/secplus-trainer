/**
 * Pure content-quality metrics behind `npm run content:report`
 * (scripts/content-report.ts does the file reading and printing). Works on
 * already validated content; nothing here touches the disk.
 */
import { normaliseText, type Card, type ObjectivesFile, type Pbq, type Question } from './schema'

export const DEFAULT_MIN_QUESTIONS = 8
export const DEFAULT_MIN_CARDS = 3
/** A file is flagged when the key is strictly the longest option in more than this share. */
export const LONGEST_KEY_THRESHOLD = 0.35
/** A pair of stems is flagged when its token Jaccard similarity is above this. */
export const DUPLICATE_THRESHOLD = 0.6

export type Counts = Record<string, number>

/** Tally `items` by `key`, with keys in sorted (numeric-aware) order. */
export function countBy<T>(items: readonly T[], key: (item: T) => string | number): Counts {
  const out: Counts = {}
  for (const item of items) {
    const k = String(key(item))
    out[k] = (out[k] ?? 0) + 1
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })),
  )
}

export const domainOf = (objective: string): string => objective.split('.')[0]

/** One answer is single-select; more is multi. (Validated content never has none.) */
export function questionType(q: Pick<Question, 'answers'>): 'single' | 'multi' {
  return q.answers.length === 1 ? 'single' : 'multi'
}

export interface Tallies {
  questions: {
    byDomain: Counts
    byObjective: Counts
    byDifficulty: Counts
    byType: Counts
  }
  cards: { byDeck: Counts; byObjective: Counts }
  pbqs: { byType: Counts; byObjective: Counts }
}

export function tally(
  questions: readonly Question[],
  cards: readonly (Card & { deck: string })[],
  pbqs: readonly Pbq[],
): Tallies {
  return {
    questions: {
      byDomain: countBy(questions, (q) => domainOf(q.objective)),
      byObjective: countBy(questions, (q) => q.objective),
      byDifficulty: countBy(questions, (q) => q.difficulty),
      byType: countBy(questions, questionType),
    },
    cards: {
      byDeck: countBy(cards, (c) => c.deck),
      byObjective: countBy(cards, (c) => c.objective),
    },
    pbqs: {
      byType: countBy(pbqs, (p) => p.type),
      byObjective: countBy(pbqs, (p) => p.objective),
    },
  }
}

// ---------------------------------------------------------------------------
// Topic coverage and thin objectives
// ---------------------------------------------------------------------------

export interface TopicCoverage {
  objective: string
  topic: string
  questions: number
  cards: number
}

/** Questions and cards tagged with each objective topic (compared after normalising text). */
export function topicCoverage(
  objectives: ObjectivesFile,
  questions: readonly Pick<Question, 'objective' | 'topics'>[],
  cards: readonly Pick<Card, 'objective' | 'topics'>[],
): TopicCoverage[] {
  const countTopic = (items: readonly { objective: string; topics?: string[] }[]) => {
    const m = new Map<string, number>()
    for (const item of items) {
      for (const t of new Set(item.topics?.map(normaliseText) ?? [])) {
        const k = `${item.objective}\n${t}`
        m.set(k, (m.get(k) ?? 0) + 1)
      }
    }
    return m
  }
  const q = countTopic(questions)
  const c = countTopic(cards)
  return objectives.domains.flatMap((d) =>
    d.objectives.flatMap((o) =>
      o.topics.map((topic) => {
        const k = `${o.id}\n${normaliseText(topic)}`
        return { objective: o.id, topic, questions: q.get(k) ?? 0, cards: c.get(k) ?? 0 }
      }),
    ),
  )
}

export interface ThinObjective {
  objective: string
  questions: number
  cards: number
  /** Which counts fall short. */
  short: ('questions' | 'cards')[]
}

/** Objectives with fewer than `minQuestions` questions or fewer than `minCards` cards. */
export function thinObjectives(
  objectives: ObjectivesFile,
  questionCounts: Counts,
  cardCounts: Counts,
  minQuestions = DEFAULT_MIN_QUESTIONS,
  minCards = DEFAULT_MIN_CARDS,
): ThinObjective[] {
  const out: ThinObjective[] = []
  for (const d of objectives.domains) {
    for (const o of d.objectives) {
      const questions = questionCounts[o.id] ?? 0
      const cards = cardCounts[o.id] ?? 0
      const short: ThinObjective['short'] = []
      if (questions < minQuestions) short.push('questions')
      if (cards < minCards) short.push('cards')
      if (short.length > 0) out.push({ objective: o.id, questions, cards, short })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Answer position and length bias
// ---------------------------------------------------------------------------

const isSingle = (q: Pick<Question, 'answers'>) => questionType(q) === 'single'

/**
 * How often the key sits at each option position (0-based index), over
 * single-answer questions. Multi-select items are left out.
 */
export function answerPositions(questions: readonly Pick<Question, 'answers'>[]): Counts {
  return countBy(questions.filter(isSingle), (q) => q.answers[0])
}

export interface LengthBias {
  /** Single-answer questions considered. */
  singles: number
  /** Of those, how many have the keyed option strictly longer than every other option. */
  keyLongest: number
  /** keyLongest / singles, or 0 when there are no singles. */
  share: number
}

/** Share of single-answer questions whose key is strictly the longest option (trimmed characters). */
export function lengthBias(
  questions: readonly Pick<Question, 'answers' | 'options'>[],
): LengthBias {
  let singles = 0
  let keyLongest = 0
  for (const q of questions) {
    if (!isSingle(q)) continue
    singles++
    const lengths = q.options.map((o) => o.trim().length)
    const key = lengths[q.answers[0]]
    if (lengths.every((len, i) => i === q.answers[0] || len < key)) keyLongest++
  }
  return { singles, keyLongest, share: singles === 0 ? 0 : keyLongest / singles }
}

export const isBiased = (b: LengthBias, threshold = LONGEST_KEY_THRESHOLD): boolean =>
  b.share > threshold

// ---------------------------------------------------------------------------
// Near-duplicate stems
// ---------------------------------------------------------------------------

/** Lowercase tokens of Unicode letters and digits, as a set. */
export function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
}

/** |A intersect B| / |A union B|; two empty sets have nothing in common (0). */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0
  let shared = 0
  for (const t of a) if (b.has(t)) shared++
  return shared / (a.size + b.size - shared)
}

export interface DuplicatePair {
  a: string
  b: string
  similarity: number
}

export interface DuplicateReport {
  /** The `top` most similar pairs, most similar first. */
  top: DuplicatePair[]
  /** How many pairs in the whole bank are above the threshold. */
  flagged: number
}

const mostSimilarFirst = (x: DuplicatePair, y: DuplicatePair) =>
  y.similarity - x.similarity || x.a.localeCompare(y.a) || x.b.localeCompare(y.b)

/**
 * Compare every pair of stems, keeping only the best `top` pairs in memory;
 * ties break on ID so the output is stable.
 */
export function nearDuplicates(
  questions: readonly Pick<Question, 'id' | 'stem'>[],
  top = 10,
  threshold = DUPLICATE_THRESHOLD,
): DuplicateReport {
  const keep = Math.max(0, top)
  const sets = questions.map((q) => tokens(q.stem))
  /** Best pairs so far, most similar first. */
  const best: DuplicatePair[] = []
  let flagged = 0
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      const similarity = jaccard(sets[i], sets[j])
      if (similarity > threshold) flagged++
      const pair = { a: questions[i].id, b: questions[j].id, similarity }
      if (best.length === keep && (keep === 0 || mostSimilarFirst(pair, best[keep - 1]) >= 0))
        continue
      let k = best.length
      while (k > 0 && mostSimilarFirst(pair, best[k - 1]) < 0) k--
      best.splice(k, 0, pair)
      if (best.length > keep) best.pop()
    }
  }
  return { top: best, flagged }
}
