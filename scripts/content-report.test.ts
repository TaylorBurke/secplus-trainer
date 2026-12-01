import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { run } from './content-report'

const VALID = join(import.meta.dirname, 'fixtures/content/valid')
const INVALID = join(import.meta.dirname, 'fixtures/content/invalid/question-not-array')

function exec(argv: string[], root = VALID) {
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

describe('content-report CLI', () => {
  it('prints a text report and exits 0 without --strict', () => {
    const r = exec([])
    expect(r.code).toBe(0)
    expect(r.out).toContain('== Questions ==')
    expect(r.out).toContain('Near-duplicate stems')
  })

  it('prints parseable JSON with --json', () => {
    const r = exec(['--json'])
    const report = JSON.parse(r.out)
    expect(report.tallies.questions.byObjective).toBeTypeOf('object')
    expect(report.flags).toBeTypeOf('number')
  })

  it('--strict exits 1 only when something is flagged', () => {
    const flagged = JSON.parse(exec(['--json']).out).flags
    // Thresholds of 0 can never flag a thin objective.
    const relaxed = exec(['--strict', '--min-questions', '0', '--min-cards', '0'])
    expect(exec(['--strict']).code).toBe(flagged > 0 ? 1 : 0)
    if (JSON.parse(exec(['--json', '--min-questions', '0', '--min-cards', '0']).out).flags === 0) {
      expect(relaxed.code).toBe(0)
    }
    // Absurdly high minimums always flag.
    expect(exec(['--strict', '--min-questions', '9999']).code).toBe(1)
  })

  it('rejects a bad number and bad content', () => {
    expect(exec(['--top', 'x']).code).toBe(2)
    const bad = exec([], INVALID)
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('content problem')
  })
})
