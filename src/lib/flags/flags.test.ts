import { buildFlagExport, flagsFileName, makeItemLookup, objectiveLink } from './index'

const lookup = makeItemLookup({
  questions: [{ id: 'q-1.1-001', objective: '1.1', stem: 'Stem' }],
  cards: [{ id: 'c-2.1-001', objective: '2.1', front: 'Front' }],
  pbqs: [{ id: 'pbq-3.1-001', objective: '3.1', prompt: 'Prompt' }],
})

describe('flag helpers', () => {
  it('looks items up across the shared ID space', () => {
    expect(lookup('q-1.1-001')).toEqual({ type: 'question', objective: '1.1', text: 'Stem' })
    expect(lookup('c-2.1-001').type).toBe('card')
    expect(lookup('pbq-3.1-001').type).toBe('pbq')
    expect(lookup('gone')).toEqual({ type: 'unknown', objective: '', text: '' })
  })

  it('links to the page that shows the objective', () => {
    expect(objectiveLink(lookup('q-1.1-001'))).toBe('/quiz?objective=1.1')
    expect(objectiveLink(lookup('c-2.1-001'))).toBe('/cards?objective=2.1')
    expect(objectiveLink(lookup('pbq-3.1-001'))).toBe('/pbq')
    expect(objectiveLink(lookup('gone'))).toBeUndefined()
  })

  it('builds export rows with type, objective and an ISO date, oldest first', () => {
    const rows = buildFlagExport(
      [
        { id: 'c-2.1-001', reason: 'typo', note: 'n', createdAt: 2_000, resolved: false },
        { id: 'gone', reason: 'other', note: '', createdAt: 1_000, resolved: true },
      ],
      lookup,
    )
    expect(rows).toEqual([
      {
        id: 'gone',
        type: 'unknown',
        objective: '',
        reason: 'other',
        note: '',
        createdAt: '1970-01-01T00:00:01.000Z',
        resolved: true,
      },
      {
        id: 'c-2.1-001',
        type: 'card',
        objective: '2.1',
        reason: 'typo',
        note: 'n',
        createdAt: '1970-01-01T00:00:02.000Z',
        resolved: false,
      },
    ])
  })

  it('names the download by local date', () => {
    expect(flagsFileName(new Date(2026, 0, 5))).toBe('secplus-flags-2026-01-05.json')
  })
})
