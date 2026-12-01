import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildReport, formatReport, run } from './content-report'

const ROOT = join(import.meta.dirname, '..')
const VALID = join(import.meta.dirname, 'fixtures/content/valid')

type F = { path: string; data: unknown }

const objectives: F = {
  path: 'objectives.json',
  data: {
    exam: 'Fixture',
    version: '1',
    domains: [
      {
        id: '1',
        title: 'D',
        weight: 100,
        objectives: [{ id: '1.1', title: 'O', topics: ['Alpha', 'Beta'] }],
      },
    ],
  },
}

function question(n: number, stem: string, options: string[], answers: number[]) {
  return {
    id: `q-1.1-${String(n).padStart(3, '0')}`,
    objective: '1.1',
    stem,
    options,
    answers,
    explanations: options.map(() => 'Because.'),
    difficulty: 1,
    topics: ['Alpha', 'Beta'],
  }
}

const deck: F = {
  path: 'cards/deck.json',
  data: {
    deck: 'deck',
    title: 'Deck',
    cards: [
      { id: 'c-deck-001', objective: '1.1', front: 'F', back: 'B', topics: ['Alpha', 'Beta'] },
    ],
  },
}

/** Key never the longest; key positions 1 and 0. */
const CLEAN_QUESTIONS: F = {
  path: 'questions/clean.json',
  data: [
    question(
      1,
      'Which port carries secure shell traffic',
      ['a rather long wrong choice', 'key', 'x'],
      [1],
    ),
    question(
      2,
      'Name the cipher with a fixed block length',
      ['key', 'a rather long wrong choice', 'x'],
      [0],
    ),
  ],
}

/** Key strictly longest in both single-answer questions. */
const BIASED_QUESTIONS: F = {
  path: 'questions/biased.json',
  data: [
    question(
      3,
      'Describe how phishing emails trick recipients',
      ['no', 'the longest key option', 'yes'],
      [1],
    ),
    question(
      4,
      'Explain why patching reduces exposure to exploits',
      ['the longest key option', 'no', 'yes'],
      [0],
    ),
  ],
}

const CLEAN = [objectives, deck, CLEAN_QUESTIONS]
const OPTS = { minQuestions: 1, minCards: 1, top: 10 }
const RELAXED = ['--min-questions', '1', '--min-cards', '1']

const dirs: string[] = []
function writeTree(files: F[]): string {
  const root = mkdtempSync(join(tmpdir(), 'content-report-'))
  dirs.push(root)
  for (const f of files) {
    mkdirSync(dirname(join(root, f.path)), { recursive: true })
    writeFileSync(join(root, f.path), JSON.stringify(f.data))
  }
  return root
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function exec(argv: string[], root: string) {
  const out: string[] = []
  const err: string[] = []
  const code = run(
    argv,
    root,
    (l) => out.push(l),
    (l) => err.push(l),
  )
  return { code, out: out.join('\n'), err: err.join('\n') }
}

describe('buildReport and formatReport', () => {
  it('reports a clean bank with no flags', () => {
    const r = buildReport(CLEAN, OPTS)
    expect(r.flags).toBe(0)
    expect(r.thin).toEqual([])
    expect(r.files).toEqual([
      {
        file: 'questions/clean.json',
        questions: 2,
        positions: { '0': 1, '1': 1 },
        lengthBias: { singles: 2, keyLongest: 0, share: 0 },
        biased: false,
      },
    ])
    const text = formatReport(r).join('\n')
    expect(text).not.toContain('FLAG')
    expect(text).toContain('0 flagged item(s)')
    expect(text).toMatch(/Topics with no questions ==\n\(none\)/)
    expect(text).toMatch(/Topics with no cards ==\n\(none\)/)
    expect(text).toMatch(/Thin objectives[^\n]*==\n\(none\)/)
    expect(text).toMatch(/PBQs ==\nby type: {6}\(none\)/)
  })

  it('totals thin objectives, biased files and duplicate pairs into flags', () => {
    const r = buildReport([objectives, CLEAN_QUESTIONS, BIASED_QUESTIONS], OPTS)
    // No cards: one thin objective. One biased file. No near-duplicates.
    expect(r.thin).toEqual([{ objective: '1.1', questions: 4, cards: 0, short: ['cards'] }])
    expect(r.files.map((f) => [f.file, f.biased, f.lengthBias.share])).toEqual([
      ['questions/biased.json', true, 1],
      ['questions/clean.json', false, 0],
    ])
    expect(r.files[0].positions).toEqual({ '0': 1, '1': 1 })
    expect(r.duplicates.flagged).toBe(0)
    expect(r.flags).toBe(2)

    const text = formatReport(r).join('\n')
    expect(text).toContain('FLAG 1.1  4 questions, 0 cards  (short: cards)')
    expect(text).toContain('FLAG questions/biased.json  2 questions, 2 single')
    expect(text).toContain('key longest:  2/2 (100%)')
    expect(text).toContain('\nquestions/clean.json  2 questions, 2 single')
    expect(text).toContain('Topics with no cards ==\n1.1  Alpha\n1.1  Beta')
    expect(text.trimEnd().endsWith('2 flagged item(s)')).toBe(true)
  })

  it('counts near-duplicate pairs above the threshold as flags', () => {
    const dup: F = {
      path: 'questions/dup.json',
      data: [
        question(1, 'Which port carries secure shell traffic', ['aaa', 'key', 'b'], [1]),
        question(2, 'Which port carries secure shell traffic?', ['key', 'aaa', 'b'], [0]),
      ],
    }
    const r = buildReport([objectives, deck, dup], OPTS)
    expect(r.duplicates.flagged).toBe(1)
    expect(r.flags).toBe(1)
    expect(formatReport(r).join('\n')).toContain('FLAG 1.00  q-1.1-001  q-1.1-002')
  })
})

describe('content-report CLI', () => {
  it('prints a text report and exits 0 without --strict, even with flags', () => {
    const r = exec([], writeTree([objectives, CLEAN_QUESTIONS, BIASED_QUESTIONS]))
    expect(r.code).toBe(0)
    expect(r.out).toContain('FLAG')
    expect(r.out).toContain('== Questions ==')
  })

  it('prints parseable JSON with --json', () => {
    const r = exec(['--json'], VALID)
    const report = JSON.parse(r.out)
    expect(report.tallies.questions.byObjective).toBeTypeOf('object')
    expect(report.flags).toBeTypeOf('number')
  })

  it('--strict exits 0 on a clean tree and 1 when flagged', () => {
    const clean = writeTree(CLEAN)
    expect(exec(['--strict', ...RELAXED], clean).code).toBe(0)
    const flagged = writeTree([...CLEAN, BIASED_QUESTIONS])
    expect(exec(['--strict', ...RELAXED], flagged).code).toBe(1)
    // Default minimums flag the thin objective even in the clean tree.
    expect(exec(['--strict'], clean).code).toBe(1)
  })

  it.each(['--min-questions', '--min-cards', '--top'])('rejects -1, 2.5 and x for %s', (flag) => {
    for (const bad of ['-1', '2.5', 'x']) {
      const r = exec([`${flag}=${bad}`], VALID)
      expect(r.code).toBe(2)
      expect(r.err).toContain(`${flag.slice(2)} must be a non-negative integer`)
    }
  })

  it('exits 2 for an unknown option', () => {
    expect(exec(['--nope'], VALID).code).toBe(2)
  })

  it('exits 2 for a missing directory or one without objectives.json', () => {
    const missing = exec([], join(tmpdir(), 'content-report-does-not-exist'))
    expect(missing.code).toBe(2)
    expect(missing.err).toContain('no objectives.json')
    expect(exec([], writeTree([deck])).code).toBe(2)
    expect(exec([join(tmpdir(), 'content-report-nope-either')], VALID).code).toBe(2)
  })

  it('exits 1 for invalid content', () => {
    const bad = exec([], writeTree([objectives, { path: 'questions/bad.json', data: { x: 1 } }]))
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('content problem')
  })
})

describe('npm script', () => {
  it('runs as the main module and prints the report', () => {
    const r = spawnSync('npm', ['run', '-s', 'content:report', '--', VALID], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('== Questions ==')
  }, 30_000)
})
