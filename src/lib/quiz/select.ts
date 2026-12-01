/**
 * Choosing which questions go into a quiz session.
 *
 * Filters:
 * - `all`: every question, sampled in proportion to the exam domain weights
 *   (the "mixed" quiz).
 * - `domain` / `objective`: a uniform random sample of that domain or objective.
 * - `weak`: attempted questions, weakest first. A question's weakness score is
 *   the mean of its own recent accuracy and its objective's recent accuracy
 *   (see accuracy.ts), so a miss in a low-accuracy objective ranks above the
 *   same miss in a strong one. Questions whose score is 1 (question and
 *   objective both perfect recently) are left out. Never-attempted questions
 *   are left out too: they belong to `unseen`. Ties are broken at random.
 * - `unseen`: questions with no attempts, sampled by domain weight like `all`.
 * - `questions`: exactly these IDs (unknown ones ignored), e.g. "retry missed".
 *
 * The pool is sorted by ID before any randomness, so the same seed gives the
 * same session whatever order the content arrives in.
 */
import type { Question } from '../content/schema'
import { indexProgress, objectiveAccuracy, recentAccuracy, type ProgressLike } from './accuracy'
import { shuffle, type Rng } from './random'

export type QuizFilter =
  | { kind: 'all' }
  | { kind: 'domain'; domain: string }
  | { kind: 'objective'; objective: string }
  | { kind: 'weak' }
  | { kind: 'unseen' }
  | { kind: 'questions'; ids: readonly string[] }

export type QuizFilterKind = QuizFilter['kind']

/** Session lengths offered on the setup screen. Any positive integer is accepted. */
export const SESSION_LENGTHS = [10, 25, 50] as const

/** A domain's exam weight, as in `objectives.json`. */
export interface DomainWeight {
  id: string
  weight: number
}

export interface SelectOptions {
  questions: readonly Question[]
  filter: QuizFilter
  /** Most questions to pick; fewer when the pool is smaller. */
  length: number
  /** Attempt history; the store's `QuestionProgress` records fit. Defaults to none. */
  progress?: Iterable<ProgressLike>
  /**
   * Exam weights for `all` and `unseen`, as relative numbers (they need not
   * sum to 100). Omitted or empty means equal weights. Otherwise every domain
   * in the pool must have a positive weight, or selection throws: a domain
   * missing from the weights would otherwise never be sampled.
   */
  domains?: readonly DomainWeight[]
  rng: Rng
}

export interface Selection {
  /** Chosen questions, in session order. */
  questions: Question[]
  /** How many questions matched the filter before trimming to `length`. 0 means empty state. */
  poolSize: number
}

/** Domain ID of an objective or question objective, e.g. `2.4` → `2`. */
export function domainOf(objective: string): string {
  const dot = objective.indexOf('.')
  return dot === -1 ? objective : objective.slice(0, dot)
}

export function selectQuestions(options: SelectOptions): Selection {
  const { filter, length, rng } = options
  if (!Number.isInteger(length) || length < 1) {
    throw new RangeError(`session length must be a positive integer, got ${length}`)
  }
  const questions = options.questions.slice().sort((a, b) => compareIds(a.id, b.id))
  const progress = indexProgress(options.progress ?? [])
  const attempted = (q: Question) => (progress.get(q.id)?.length ?? 0) > 0

  switch (filter.kind) {
    case 'all':
      return weightedSample(questions, length, options.domains, rng)
    case 'unseen':
      return weightedSample(
        questions.filter((q) => !attempted(q)),
        length,
        options.domains,
        rng,
      )
    case 'domain':
      return uniformSample(
        questions.filter((q) => domainOf(q.objective) === filter.domain),
        length,
        rng,
      )
    case 'objective':
      return uniformSample(
        questions.filter((q) => q.objective === filter.objective),
        length,
        rng,
      )
    case 'questions': {
      const ids = new Set(filter.ids)
      return uniformSample(
        questions.filter((q) => ids.has(q.id)),
        length,
        rng,
      )
    }
    case 'weak': {
      const ranked = rankWeak(questions, progress, rng)
      return {
        questions: shuffle(
          ranked.slice(0, length).map((r) => r.question),
          rng,
        ),
        poolSize: ranked.length,
      }
    }
  }
}

export interface WeakRank {
  question: Question
  /** 0 (always wrong) to 1 (always right); lower is weaker. */
  score: number
}

/**
 * Attempted questions with a weakness score below 1, weakest first, ties in
 * random order. Exported so stats and tests can see why a question ranked.
 */
export function rankWeak(
  questions: readonly Question[],
  progress: ReadonlyMap<string, readonly { at: number; correct: boolean }[]>,
  rng: Rng,
): WeakRank[] {
  const byObjective = objectiveAccuracy(questions, progress)
  const ranked: WeakRank[] = []
  for (const question of questions) {
    const own = recentAccuracy(progress.get(question.id))
    if (own === null) continue
    const objective = byObjective.get(question.objective) ?? own
    const score = (own + objective) / 2
    if (score < 1) ranked.push({ question, score })
  }
  // Shuffle first, then a stable sort: equal scores end up in random order.
  return shuffle(ranked, rng).sort((a, b) => a.score - b.score)
}

function uniformSample(pool: readonly Question[], length: number, rng: Rng): Selection {
  return { questions: shuffle(pool, rng).slice(0, length), poolSize: pool.length }
}

/**
 * Sample `length` questions with each domain's share set by its exam weight
 * (see `apportion`), then shuffle the lot so domains are interleaved.
 */
function weightedSample(
  pool: readonly Question[],
  length: number,
  domains: readonly DomainWeight[] | undefined,
  rng: Rng,
): Selection {
  const groups = new Map<string, Question[]>()
  for (const q of pool) {
    const d = domainOf(q.objective)
    const group = groups.get(d)
    if (group) group.push(q)
    else groups.set(d, [q])
  }
  const quotas = apportion(
    length,
    [...groups].map(([id, qs]) => ({ id, weight: weightFor(id, domains), available: qs.length })),
  )
  const picked: Question[] = []
  for (const [id, qs] of groups) {
    picked.push(...shuffle(qs, rng).slice(0, quotas.get(id) ?? 0))
  }
  return { questions: shuffle(picked, rng), poolSize: pool.length }
}

/** A domain's weight, or 1 for every domain when no weights are given. */
function weightFor(domain: string, domains: readonly DomainWeight[] | undefined): number {
  if (!domains || domains.length === 0) return 1
  const weight = domains.find((d) => d.id === domain)?.weight
  if (weight === undefined) {
    throw new RangeError(`domain ${domain} has questions but no weight`)
  }
  if (!Number.isFinite(weight) || weight <= 0) {
    throw new RangeError(`domain ${domain} has weight ${weight}; weights must be positive`)
  }
  return weight
}

export interface Bucket {
  id: string
  /** Relative weight; need not sum to anything in particular. */
  weight: number
  /** Most items this bucket can give. */
  available: number
}

/**
 * Split `total` items across buckets in proportion to their weights, using the
 * largest-remainder method, never giving a bucket more than it has.
 *
 * When a bucket's share is more than it has, it gives everything and the rest
 * is shared out again among the others by weight. Buckets with weight 0 only
 * contribute once every weighted bucket is exhausted. The result sums to
 * `min(total, sum of available)`. Remainder ties go to the larger weight, then
 * the lower ID, so the result is deterministic.
 *
 * Bad input is clamped rather than trusted: `total` and `available` are
 * floored and treated as 0 when negative or not finite, and a weight that is
 * negative or not finite counts as 0. Repeated bucket IDs throw.
 */
export function apportion(total: number, buckets: readonly Bucket[]): Map<string, number> {
  const count = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
  const valid = (w: number) => Number.isFinite(w) && w > 0
  // Scale weights to at most 1 so huge ones can't overflow when summed.
  const top = Math.max(0, ...buckets.map((b) => (valid(b.weight) ? b.weight : 0)))
  const clean: Bucket[] = buckets.map((b) => ({
    id: b.id,
    weight: valid(b.weight) ? b.weight / top : 0,
    available: count(b.available),
  }))
  const alloc = new Map(clean.map((b) => [b.id, 0]))
  if (alloc.size !== clean.length) throw new RangeError('bucket IDs must be unique')
  const capacity = clean.reduce((sum, b) => sum + b.available, 0)
  let left = Math.min(count(total), capacity)

  while (left > 0) {
    const active = clean.filter((b) => (alloc.get(b.id) ?? 0) < b.available)
    const weighted = active.filter((b) => b.weight > 0)
    const group = weighted.length > 0 ? weighted : active
    const weightOf = (b: Bucket) => (weighted.length > 0 ? b.weight : 1)
    const sum = group.reduce((s, b) => s + weightOf(b), 0)
    const room = (b: Bucket) => b.available - (alloc.get(b.id) ?? 0)
    const quota = (b: Bucket) => (left * weightOf(b)) / sum

    // A bucket whose share would exceed what it has gives all it has; then
    // share the rest out again, since the other buckets' shares grow.
    const full = group.filter((b) => quota(b) >= room(b))
    if (full.length > 0) {
      for (const b of full) {
        left -= room(b)
        alloc.set(b.id, b.available)
      }
      continue
    }

    // Every share now fits, so floor + 1 never exceeds what a bucket has.
    const shares = group.map((b) => ({ b, q: quota(b) }))
    for (const { b, q } of shares) {
      const take = Math.min(Math.floor(q), left)
      alloc.set(b.id, (alloc.get(b.id) ?? 0) + take)
      left -= take
    }
    shares.sort(
      (x, y) =>
        y.q - Math.floor(y.q) - (x.q - Math.floor(x.q)) ||
        weightOf(y.b) - weightOf(x.b) ||
        compareIds(x.b.id, y.b.id),
    )
    // Normally fewer than one per bucket is left; looping covers float rounding.
    const extra = shares.slice(0, left)
    for (const { b } of extra) alloc.set(b.id, (alloc.get(b.id) ?? 0) + 1)
    left -= extra.length
  }
  return alloc
}

/** Natural order for IDs, so `q-4.10-001` sorts after `q-4.9-001`. */
function compareIds(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}
