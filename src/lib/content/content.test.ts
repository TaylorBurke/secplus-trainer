import { assembleContent, assembleFromGlob } from './assemble'
import { classifyPath } from './files'
import { content } from './loader'
import {
  ConfigFillPbqSchema,
  MatchPbqSchema,
  OrderingPbqSchema,
  PbqSchema,
  own,
  type Pbq,
} from './schema'
import { formatPath } from './validate'

describe('classifyPath', () => {
  it.each([
    ['objectives.json', 'objectives', 'objectives'],
    ['questions/domain-2.json', 'questions', 'domain-2'],
    ['questions/domain-2/2.4.json', 'questions', '2.4'],
    ['cards/ports.json', 'deck', 'ports'],
    ['pbqs/pbq-match-001.json', 'pbq', 'pbq-match-001'],
  ])('%s is %s', (path, kind, stem) => {
    expect(classifyPath(path)).toEqual({ kind, stem })
  })

  it.each(['notes.json', 'cards/sub/ports.json', 'pbqs/a/b.json', 'questions/readme.md'])(
    'ignores %s',
    (path) => expect(classifyPath(path)).toBeNull(),
  )
})

describe('own', () => {
  it('reads own keys only, never inherited ones', () => {
    const record: Record<string, number> = { a: 1 }
    expect(own(record, 'a')).toBe(1)
    expect(own(record, 'constructor')).toBeUndefined()
    expect(own(record, 'toString')).toBeUndefined()
  })
})

describe('formatPath', () => {
  it('joins keys with dots and indexes with brackets', () => {
    expect(formatPath(['payload', 'items', 0, 'id'])).toBe('payload.items[0].id')
    expect(formatPath([2])).toBe('[2]')
    expect(formatPath([])).toBe('')
  })
})

const match = {
  id: 'pbq-match-002',
  objective: '1.1',
  type: 'match',
  prompt: 'Match each port to its protocol.',
  explanation: 'Well-known ports.',
  payload: {
    items: [
      { id: 'p22', label: '22' },
      { id: 'p443', label: '443' },
    ],
    targets: [
      { id: 'ssh', label: 'SSH' },
      { id: 'https', label: 'HTTPS' },
    ],
    allowMultiplePerTarget: false,
  },
  solution: { placements: { p22: 'ssh', p443: 'https' } },
}

describe('PBQ schema variants', () => {
  it('accepts one item per target when allowMultiplePerTarget is false', () => {
    expect(MatchPbqSchema.safeParse(match).success).toBe(true)
  })

  it('accepts a full ordering without pick', () => {
    const r = OrderingPbqSchema.safeParse({
      id: 'pbq-ordering-002',
      objective: '4.8',
      type: 'ordering',
      prompt: 'Order these.',
      explanation: 'Because.',
      payload: {
        items: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
      },
      solution: { order: ['b', 'a'] },
    })
    expect(r.success).toBe(true)
  })

  it('accepts several values for a blank, each exactly one of the options', () => {
    const r = ConfigFillPbqSchema.safeParse({
      id: 'pbq-config-fill-002',
      objective: '3.2',
      type: 'config-fill',
      prompt: 'Fill the blank.',
      explanation: 'Either works.',
      payload: {
        columns: [{ id: 'proto', label: 'Protocol', options: ['TCP', 'UDP', 'Any'] }],
        rows: [{ id: 'r1', cells: [{ blank: 'b1' }] }],
      },
      solution: { blanks: { b1: ['TCP', 'Any'] } },
    })
    expect(r.success).toBe(true)
  })

  it('narrows payload and solution on type', () => {
    const pbq: Pbq = PbqSchema.parse(match)
    if (pbq.type !== 'match') throw new Error('expected match')
    expect(pbq.payload.targets).toHaveLength(2)
    expect(pbq.solution.placements.p22).toBe('ssh')
  })
})

describe('assembleContent', () => {
  it('sorts files into typed collections, ignoring unknown paths', () => {
    const q = (id: string) => ({ id, objective: '1.1' })
    const c = assembleContent({
      'questions/b.json': [q('q-1.1-002')],
      'questions/a/x.json': [q('q-1.1-001')],
      'cards/ports.json': { deck: 'ports', title: 'Ports', cards: [{ id: 'c-ports-001' }] },
      'cards/acronyms.json': {
        deck: 'acronyms',
        title: 'Acronyms',
        cards: [{ id: 'c-acronyms-001' }],
      },
      'pbqs/pbq-match-001.json': { id: 'pbq-match-001' },
      'notes.json': { ignored: true },
    })
    expect(c.objectives).toBeNull()
    expect(c.questions.map((x) => x.id)).toEqual(['q-1.1-001', 'q-1.1-002'])
    expect(c.decks.map((d) => d.deck)).toEqual(['acronyms', 'ports'])
    expect(c.cards.map((x) => x.id)).toEqual(['c-acronyms-001', 'c-ports-001'])
    expect(c.pbqs.map((x) => x.id)).toEqual(['pbq-match-001'])
  })
})

describe('loader', () => {
  it('loads content/ through import.meta.glob', () => {
    expect(Array.isArray(content.questions)).toBe(true)
    expect(Array.isArray(content.decks)).toBe(true)
    expect(Array.isArray(content.pbqs)).toBe(true)
  })

  it('assembles the valid fixture tree from a real glob', () => {
    const modules = import.meta.glob<unknown>('/scripts/fixtures/content/valid/**/*.json', {
      eager: true,
      import: 'default',
    })
    const c = assembleFromGlob(modules, '/scripts/fixtures/content/valid/')
    expect(c.objectives?.domains.map((d) => d.id)).toEqual(['1', '2'])
    expect(c.questions.map((q) => q.id)).toEqual(['q-1.1-001', 'q-1.2-001', 'q-2.1-001'])
    expect(c.decks.map((d) => d.deck)).toEqual(['acronyms'])
    expect(c.cards).toHaveLength(2)
    expect(c.pbqs.map((p) => p.type)).toEqual(['config-fill', 'log-analysis', 'match', 'ordering'])
  })
})
