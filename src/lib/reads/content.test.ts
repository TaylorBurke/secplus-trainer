/**
 * Checks on the reads shipped in content/reads that the schema can't express.
 */
import { content } from '../content/loader'
import { searchReads, buildSearchIndex } from '.'

const real = content.reads.filter((r) => r.reveal.kind === 'real')

/** The incident's name without the year: "Equifax data breach (2017)" -> "Equifax". */
const firstWord = (incident: string) => incident.split(/[\s(]/)[0]

describe('shipped reads', () => {
  it('has reads, including at least one real incident and one series', () => {
    expect(content.reads.length).toBeGreaterThan(0)
    expect(real.length).toBeGreaterThan(0)
    expect(content.reads.some((r) => r.series)).toBe(true)
  })

  it.each(real.map((r) => [r.id, r] as const))(
    '%s keeps the real incident secret until the reveal',
    (_id, read) => {
      if (read.reveal.kind !== 'real') return
      const name = firstWord(read.reveal.incident)
      const story = JSON.stringify({
        title: read.title,
        summary: read.summary,
        body: read.body,
        check: read.check,
      })
      expect(story.toLowerCase()).not.toContain(name.toLowerCase())
      // Search ignores the reveal, so the name can't find it either.
      expect(searchReads(buildSearchIndex(content.reads), name)).not.toContain(read)
    },
  )

  it('spreads the check answers across option positions', () => {
    const positions = new Set(content.reads.flatMap((r) => r.check.map((c) => c.answer)))
    expect(positions.size).toBeGreaterThan(1)
  })

  it('links each main objective to quiz questions', () => {
    const quizzable = new Set(content.questions.map((q) => q.objective))
    for (const r of content.reads) expect(quizzable).toContain(r.objectives[0])
  })
})
