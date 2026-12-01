import { pbqRegistry } from './registry'

describe('pbqRegistry', () => {
  it('marks only the wide-exhibit types as cramped on phones', () => {
    expect(pbqRegistry['log-analysis'].cramped).toBe(true)
    expect(pbqRegistry['config-fill'].cramped).toBe(true)
    expect(pbqRegistry.match.cramped).toBeFalsy()
    expect(pbqRegistry.ordering.cramped).toBeFalsy()
  })
})
