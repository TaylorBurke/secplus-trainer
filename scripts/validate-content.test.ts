import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatIssue, validateContent, type ContentFile } from '../src/lib/content/validate'
import { readContentDir, run } from './validate-content'

const FIXTURES = join(import.meta.dirname, 'fixtures/content')
const VALID = join(FIXTURES, 'valid')
const INVALID = join(FIXTURES, 'invalid')

/** The valid tree with one invalid case's files added on top (same path replaces). */
function overlay(name: string): ContentFile[] {
  const files = new Map(readContentDir(VALID).map((f) => [f.path, f]))
  for (const f of readContentDir(join(INVALID, name))) files.set(f.path, f)
  return [...files.values()]
}

/**
 * Each invalid fixture and the line (file, ID, reason) it must produce. An
 * array lists several lines that must all appear.
 */
const CASES: Record<string, string | string[]> = {
  'unexpected-file': 'content/notes/todo.json  unexpected file',
  'question-unknown-key': 'content/questions/domain-1.json  q-1.1-001  Unrecognized key: "answer"',
  'question-missing-field': 'q-1.1-001  stem: Invalid input',
  'question-not-array': 'content/questions/domain-1.json  a question file must be a JSON array',
  'question-id-format': 'q-1.1-1  id: must look like "q-2.4-007"',
  'question-id-objective-mismatch': 'q-1.2-009  id: ID objective 1.2 does not match objective 1.1',
  'question-too-few-options': 'q-1.1-001  options: Too small',
  'question-too-many-options': 'q-1.1-001  options: Too big',
  'question-answer-out-of-range':
    'q-1.1-001  answers[0]: answer index 4 is out of range (4 options)',
  'question-answer-duplicate': 'q-1.1-001  answers[1]: duplicate answer index 1',
  'question-answer-empty': 'q-1.1-001  answers: Too small',
  'question-all-correct': 'q-2.1-002  answers: at least one option must be wrong',
  'question-explanations-length': 'q-1.1-001  explanations: has 1 explanations for 4 options',
  'question-duplicate-option': 'q-1.1-001  options[2]: duplicate option text',
  'question-difficulty': 'q-1.1-001  difficulty: Invalid option',
  'question-empty-stem': 'q-1.1-001  stem: must not be empty',
  'duplicate-id-across-files':
    'content/questions/extra.json  q-1.1-001  duplicate ID (first used in questions/domain-1.json)',
  'duplicate-id-same-file': 'content/questions/domain-1.json  q-1.1-001  duplicate ID',
  'unknown-objective': 'q-3.1-001  objective 3.1 is not in objectives.json',
  'unknown-topic': 'q-1.1-001  topic "Firewalls" is not a topic of objective 1.1',
  'topic-from-other-objective':
    'q-1.1-001  topic "Least privilege" is not a topic of objective 1.1',
  'objectives-weights': 'content/objectives.json  domains: domain weights sum to 90, expected 100',
  'objectives-wrong-domain': 'domains[1].objectives[0].id: objective 1.3 is not in domain 2',
  'objectives-duplicate-objective': 'domains[0].objectives[1].id: duplicate objective 1.1',
  'objectives-duplicate-domain': 'domains[1].id: duplicate domain 1',
  'objectives-no-topics': 'domains[0].objectives[0].topics: Too small',
  'objectives-missing-version': 'content/objectives.json  version: Invalid input',
  'deck-file-name': 'content/cards/acronyms.json  deck "ports" must match the file name',
  'card-id-deck': 'c-ports-001  id: ID deck "ports" does not match deck "acronyms"',
  'card-unknown-objective': 'c-acronyms-001  objective 9.9 is not in objectives.json',
  'pbq-file-name': 'pbq-match-001  ID must match the file name "pbq-match-002.json"',
  'pbq-id-type': 'pbq-ordering-002  id: ID type "ordering" does not match type "match"',
  'pbq-unknown-type': 'pbq-match-001  type: Invalid discriminator value',
  'match-missing-placement': 'item "coffee" has no placement',
  'match-unknown-target': 'solution.placements.acl: unknown target "admin"',
  'match-unknown-item': 'solution.placements.badge: unknown item "badge"',
  'match-target-taken': 'target "physical" already holds "lock"',
  'match-duplicate-item': 'payload.items[1].id: duplicate ID "lock"',
  'match-nothing-placed': 'at least one item must be placed',
  'ordering-unknown-item': 'solution.order[2]: unknown item "escalate"',
  'ordering-repeated-item': 'solution.order[2]: item "collect" appears twice',
  'ordering-pick-mismatch': 'payload.pick: pick is 2 but the solution orders 3 items',
  'ordering-subset-without-pick': 'payload.pick: solution orders 3 of 4 items',
  'analysis-index-out-of-range': 'solution.answers.kind: answer index 3 is out of range',
  'analysis-multi-out-of-range': 'solution.answers.which: answer index 5 is out of range',
  'analysis-line-out-of-range': 'solution.answers.bad: line 5 is out of range',
  'analysis-line-zero': 'solution.answers.bad: line 0 is out of range',
  'analysis-unknown-exhibit': 'payload.questions[3].exhibit: unknown exhibit "syslog"',
  'analysis-missing-answer': 'solution.answers.src: question "src" has no answer',
  'analysis-unknown-question': 'solution.answers.extra: unknown question "extra"',
  'analysis-wrong-shape': 'solution.answers.kind: a single answer is one option index',
  'analysis-unknown-kind': 'payload.questions[0].kind: Invalid discriminator value',
  'config-value-not-an-option':
    'solution.blanks.web-port[0]: "8443" is not an option in column "port"',
  'config-missing-blank': 'blank "rest-action" has no accepted values',
  'config-unknown-blank': 'solution.blanks.other: unknown blank "other"',
  'config-cell-count': 'payload.rows[1].cells: has 2 cells for 3 columns',
  'config-column-without-options': 'column "src" has a blank but no options',
  'config-duplicate-blank': 'duplicate blank ID "web-action"',
  'config-no-blanks': 'payload.rows: has no blanks',
  // IDs that exist on Object.prototype are rejected, and lookups by ID only
  // see the object's own keys (so "constructor" is not found by accident).
  'reserved-id-match': [
    'payload.items[3].id: is a reserved name',
    'solution.placements: item "constructor" has no placement',
  ],
  'reserved-id-analysis': [
    'payload.questions[0].id: is a reserved name',
    'solution.answers.constructor: question "constructor" has no answer',
  ],
  'reserved-id-config': [
    'payload.rows[1].cells[2].blank: is a reserved name',
    'blank "constructor" has no accepted values',
  ],
  'pbq-unknown-objective':
    'content/pbqs/pbq-match-001.json  pbq-match-001  objective 9.9 is not in objectives.json',
  'pbq-unknown-topic': 'pbq-ordering-001  topic "Firewalls" is not a topic of objective 2.1',
  'card-unknown-topic': 'c-acronyms-001  topic "Firewalls" is not a topic of objective 1.1',
  'duplicate-id-card-reuses-question':
    'content/questions/domain-1.json  q-1.1-001  duplicate ID (first used in cards/acronyms.json)',
  'duplicate-id-pbq-reuses-card':
    'content/pbqs/c-acronyms-001.json  c-acronyms-001  duplicate ID (first used in cards/acronyms.json)',
  // An invalid objectives.json is reported, and other files are still checked
  // against the objectives that can be read from it.
  'objectives-invalid-still-checks': [
    'content/objectives.json  domains: domain weights sum to 90, expected 100',
    'q-1.1-001  topic "Firewalls" is not a topic of objective 1.1',
  ],
  'objectives-unreadable': [
    'content/objectives.json  domains: Invalid input',
    'content/objectives.json  has no readable objectives, so objective and topic checks were skipped for 11 item(s)',
  ],
  'ordering-order-too-short': 'solution.order: Too small',
  'ordering-pick-too-small': 'payload.pick: Too small',
  'analysis-empty-exhibit': 'payload.exhibits[0].lines: Too small',
  'config-one-option': 'payload.columns[2].options: Too small',
  'objectives-weight-fraction': 'domains[0].weight: Invalid input: expected int',
  'objectives-weight-zero': 'domains[0].weight: Too small',
  'objectives-domain-id': 'domains[1].id: must be a single digit',
  'config-value-wrong-case':
    'solution.blanks.web-action[0]: "allow" is not an option in column "action"',
  'topic-wrong-case': 'q-1.1-001  topic "physical controls" is not a topic of objective 1.1',
  'read-file-name':
    'content/reads/read-003.json  read-001  ID must match the file name "read-003.json"',
  'read-id-format': 'read-1  id: must look like "read-004"',
  'read-too-short': 'read-001  body: has 2 words; a read needs 500 to 1300',
  'read-starts-with-heading': 'read-001  body[0]: must not start with a heading',
  'read-unclosed-bold': 'read-001  body[0].text: has an unclosed ** (bold) marker',
  'read-check-answer-out-of-range': 'check[0].answer: answer index 3 is out of range (3 options)',
  'read-one-check': 'read-001  check: Too small',
  'read-real-without-sources': 'read-001  reveal.sources: Too small',
  'read-http-source': 'reveal.sources[0].url: must be an https:// URL',
  'read-unknown-objective': 'read-001  objective 9.9 is not in objectives.json',
  'read-topic-from-other-objective':
    'read-001  topic "Log review" is not a topic of any of objectives 1.1, 1.2',
  'read-series-gap':
    'read-002  series "badge" parts must run 1 to 2 with no gaps or repeats (found part 3 at position 2)',
  'read-series-title-mismatch':
    'read-002  series "badge" title "Another title" differs from "The badge"',
  'read-series-id-order':
    'read-001  series "badge" part 2 must have a higher ID number than part 1 (read-002)',
  'duplicate-id-read-reuses-question':
    'content/reads/q-1.1-001.json  q-1.1-001  duplicate ID (first used in questions/domain-1.json)',
}

describe('valid content', () => {
  it('passes the valid fixture tree', () => {
    const { issues, counts } = validateContent(readContentDir(VALID))
    expect(issues).toEqual([])
    expect(counts).toEqual({ questions: 3, cards: 2, decks: 1, pbqs: 4, reads: 2 })
  })

  it('passes an empty tree and a missing directory', () => {
    expect(validateContent([]).issues).toEqual([])
    expect(readContentDir(join(FIXTURES, 'does-not-exist'))).toEqual([])
  })
})

describe('invalid content fixtures', () => {
  it('has an expectation for every fixture directory', () => {
    expect(readdirSync(INVALID).sort()).toEqual(Object.keys(CASES).sort())
  })

  it.each(Object.entries(CASES))('%s', (name, expected) => {
    const lines = validateContent(overlay(name)).issues.map(formatIssue)
    for (const want of [expected].flat()) {
      expect(
        lines.some((l) => l.includes(want)),
        `expected "${want}" in:\n${lines.join('\n')}`,
      ).toBe(true)
    }
  })
})

describe('missing objectives.json', () => {
  const objectivesless = () => readContentDir(VALID).filter((f) => f.path !== 'objectives.json')

  it('fails when content references objectives', () => {
    const { issues } = validateContent(objectivesless())
    expect(issues).toHaveLength(1)
    expect(formatIssue(issues[0])).toBe(
      'content/objectives.json  missing: 11 item(s) reference objectives that cannot be checked',
    )
  })

  it('passes when no item references an objective yet', () => {
    const files = [
      { path: 'questions/domain-1.json', data: [] },
      { path: 'cards/ports.json', data: { deck: 'ports', title: 'Ports', cards: [] } },
    ]
    expect(validateContent(files).issues).toEqual([])
  })
})

describe('run', () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  function tree(files: Record<string, string>): string {
    dir = mkdtempSync(join(tmpdir(), 'content-'))
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), body)
    }
    return dir
  }

  it('returns 0 and a summary for valid content', () => {
    const out: string[] = []
    expect(
      run(
        VALID,
        (l) => out.push(l),
        () => {},
      ),
    ).toBe(0)
    expect(out).toEqual(['Content OK: 3 questions, 2 cards in 1 decks, 4 PBQs, 2 reads'])
  })

  it('returns 1 and one line per problem', () => {
    const err: string[] = []
    expect(
      run(
        join(INVALID, 'question-not-array'),
        () => {},
        (l) => err.push(l),
      ),
    ).toBe(1)
    expect(err[0]).toBe('content/questions/domain-1.json  a question file must be a JSON array')
    expect(err.at(-1)).toMatch(/1 content problem\(s\)/)
  })

  it('reports malformed JSON with the file name', () => {
    const root = tree({ 'questions/broken.json': '[{"id": ', 'README.md': '# not JSON, ignored' })
    const err: string[] = []
    expect(
      run(
        root,
        () => {},
        (l) => err.push(l),
      ),
    ).toBe(1)
    expect(err[0]).toMatch(/^content\/questions\/broken\.json {2}invalid JSON: /)
  })

  it('reads nested question folders with forward-slash paths', () => {
    const root = tree({ 'questions/a/b.json': '[]' })
    expect(readContentDir(root)).toEqual([{ path: 'questions/a/b.json', data: [] }])
  })
})
