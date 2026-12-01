/**
 * npm run content:report [-- <dir>] [--json] [--strict]
 *               [--min-questions N] [--min-cards N] [--top N]
 *
 * Content coverage and quality report: counts, topic gaps, thin objectives,
 * answer-position spread, answer-length bias and near-duplicate stems.
 * Reads content/ (or <dir>) with the same reader and validator as
 * `npm run validate:content`; invalid content prints its problems and exits 1.
 * `--strict` also exits 1 when anything is flagged (thin objective, biased
 * file, near-duplicate pair). Without it flags never change the exit code.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { assembleContent } from '../src/lib/content/assemble'
import { classifyPath } from '../src/lib/content/files'
import {
  DEFAULT_MIN_CARDS,
  DEFAULT_MIN_QUESTIONS,
  DUPLICATE_THRESHOLD,
  LONGEST_KEY_THRESHOLD,
  answerPositions,
  isBiased,
  lengthBias,
  nearDuplicates,
  tally,
  thinObjectives,
  topicCoverage,
  type Counts,
  type DuplicateReport,
  type LengthBias,
  type Tallies,
  type ThinObjective,
  type TopicCoverage,
} from '../src/lib/content/report'
import type { Question } from '../src/lib/content/schema'
import { formatIssue, validateContent } from '../src/lib/content/validate'
import { readContentDir } from './validate-content'

export interface FileStats {
  file: string
  questions: number
  positions: Counts
  lengthBias: LengthBias
  biased: boolean
}

export interface Report {
  tallies: Tallies
  topics: { zeroQuestions: TopicCoverage[]; zeroCards: TopicCoverage[] }
  thin: ThinObjective[]
  thresholds: { minQuestions: number; minCards: number; longestKey: number; duplicate: number }
  files: FileStats[]
  duplicates: DuplicateReport
  /** Number of flagged items: thin objectives, biased files, near-duplicate pairs. */
  flags: number
}

export interface Options {
  minQuestions: number
  minCards: number
  top: number
}

export const DEFAULT_OPTIONS: Options = {
  minQuestions: DEFAULT_MIN_QUESTIONS,
  minCards: DEFAULT_MIN_CARDS,
  top: 10,
}

/** Build the report from validated content files. */
export function buildReport(
  files: { path: string; data: unknown }[],
  opts: Options = DEFAULT_OPTIONS,
): Report {
  const content = assembleContent(Object.fromEntries(files.map((f) => [f.path, f.data])))
  const cards = content.decks.flatMap((d) => d.cards.map((c) => ({ ...c, deck: d.deck })))
  const tallies = tally(content.questions, cards, content.pbqs)

  const coverage = content.objectives
    ? topicCoverage(content.objectives, content.questions, cards)
    : []
  const thin = content.objectives
    ? thinObjectives(
        content.objectives,
        tallies.questions.byObjective,
        tallies.cards.byObjective,
        opts.minQuestions,
        opts.minCards,
      )
    : []

  const fileStats: FileStats[] = files
    .filter((f) => classifyPath(f.path)?.kind === 'questions')
    .map((f) => {
      const qs = f.data as Question[]
      const bias = lengthBias(qs)
      return {
        file: f.path,
        questions: qs.length,
        positions: answerPositions(qs),
        lengthBias: bias,
        biased: isBiased(bias),
      }
    })
    .sort((a, b) => a.file.localeCompare(b.file))

  const duplicates = nearDuplicates(content.questions, opts.top)
  return {
    tallies,
    topics: {
      zeroQuestions: coverage.filter((t) => t.questions === 0),
      zeroCards: coverage.filter((t) => t.cards === 0),
    },
    thin,
    thresholds: {
      minQuestions: opts.minQuestions,
      minCards: opts.minCards,
      longestKey: LONGEST_KEY_THRESHOLD,
      duplicate: DUPLICATE_THRESHOLD,
    },
    files: fileStats,
    duplicates,
    flags: thin.length + fileStats.filter((f) => f.biased).length + duplicates.flagged,
  }
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`
const counts = (c: Counts) =>
  Object.keys(c).length === 0
    ? '(none)'
    : Object.entries(c)
        .map(([k, v]) => `${k}=${v}`)
        .join('  ')

/** The report as readable text, one string per line. */
export function formatReport(r: Report): string[] {
  const out: string[] = []
  const section = (title: string) => out.push('', `== ${title} ==`)
  const list = (items: string[]) => out.push(...(items.length > 0 ? items : ['(none)']))
  const { questions: q, cards: c, pbqs: p } = r.tallies

  section('Questions')
  out.push(
    `total:         ${Object.values(q.byType).reduce((a, b) => a + b, 0)}`,
    `by domain:     ${counts(q.byDomain)}`,
    `by difficulty: ${counts(q.byDifficulty)}`,
    `by type:       ${counts(q.byType)}`,
    `by objective:  ${counts(q.byObjective)}`,
  )
  section('Cards')
  out.push(`by deck:      ${counts(c.byDeck)}`, `by objective: ${counts(c.byObjective)}`)
  section('PBQs')
  out.push(`by type:      ${counts(p.byType)}`, `by objective: ${counts(p.byObjective)}`)

  section('Topics with no questions')
  list(r.topics.zeroQuestions.map((t) => `${t.objective}  ${t.topic}`))
  section('Topics with no cards')
  list(r.topics.zeroCards.map((t) => `${t.objective}  ${t.topic}`))

  section(
    `Thin objectives (< ${r.thresholds.minQuestions} questions or < ${r.thresholds.minCards} cards)`,
  )
  list(
    r.thin.map(
      (t) =>
        `FLAG ${t.objective}  ${t.questions} questions, ${t.cards} cards  (short: ${t.short.join(', ')})`,
    ),
  )

  section(
    `Answer position and length bias per file (flag: key longest in > ${pct(r.thresholds.longestKey)})`,
  )
  for (const f of r.files) {
    const b = f.lengthBias
    out.push(
      `${f.biased ? 'FLAG ' : ''}${f.file}  ${f.questions} questions, ${b.singles} single`,
      `    key position: ${counts(f.positions)}`,
      `    key longest:  ${b.keyLongest}/${b.singles} (${pct(b.share)})`,
    )
  }
  if (r.files.length === 0) out.push('(no question files)')

  section(
    `Near-duplicate stems (flag: Jaccard > ${r.thresholds.duplicate}; ${r.duplicates.flagged} flagged)`,
  )
  list(
    r.duplicates.top.map(
      (d) =>
        `${d.similarity > r.thresholds.duplicate ? 'FLAG ' : ''}${d.similarity.toFixed(2)}  ${d.a}  ${d.b}`,
    ),
  )

  out.push('', `${r.flags} flagged item(s)`)
  return out.slice(1)
}

function intArg(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`)
  return n
}

/** Run the CLI with the given arguments. Returns the exit code. */
export function run(
  argv: string[],
  defaultRoot: string,
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
): number {
  let args: ReturnType<typeof parseArgs<{ options: typeof OPTION_SPEC; allowPositionals: true }>>
  let opts: Options
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: OPTION_SPEC })
    const v = args.values
    opts = {
      minQuestions: intArg('min-questions', v['min-questions'], DEFAULT_OPTIONS.minQuestions),
      minCards: intArg('min-cards', v['min-cards'], DEFAULT_OPTIONS.minCards),
      top: intArg('top', v.top, DEFAULT_OPTIONS.top),
    }
  } catch (e) {
    err(e instanceof Error ? e.message : String(e))
    return 2
  }

  const root = resolve(args.positionals[0] ?? defaultRoot)
  if (!existsSync(join(root, 'objectives.json'))) {
    err(`${root}: no objectives.json; is this a content directory?`)
    return 2
  }
  const files = readContentDir(root)
  const { issues } = validateContent(files)
  if (issues.length > 0) {
    for (const issue of issues) err(formatIssue(issue))
    err(`\n${issues.length} content problem(s); run npm run validate:content and fix them first`)
    return 1
  }
  const report = buildReport(files as { path: string; data: unknown }[], opts)
  if (args.values.json) out(JSON.stringify(report, null, 2))
  else for (const line of formatReport(report)) out(line)
  return args.values.strict && report.flags > 0 ? 1 : 0
}

const OPTION_SPEC = {
  json: { type: 'boolean' },
  strict: { type: 'boolean' },
  'min-questions': { type: 'string' },
  'min-cards': { type: 'string' },
  top: { type: 'string' },
} as const

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exitCode = run(
    process.argv.slice(2),
    fileURLToPath(new URL('../content', import.meta.url)),
  )
}
