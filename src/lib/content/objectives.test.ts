import { content } from './loader'

const EXPECTED_IDS = [
  '1.1', '1.2', '1.3', '1.4',
  '2.1', '2.2', '2.3', '2.4', '2.5',
  '3.1', '3.2', '3.3', '3.4',
  '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9',
  '5.1', '5.2', '5.3', '5.4', '5.5', '5.6',
] // prettier-ignore

describe('SY0-701 objectives.json', () => {
  const domains = content.objectives?.domains ?? []

  it('has the five domains with the official weights', () => {
    expect(domains.map((d) => d.id)).toEqual(['1', '2', '3', '4', '5'])
    expect(domains.map((d) => d.weight)).toEqual([12, 22, 18, 28, 20])
    expect(domains.reduce((sum, d) => sum + d.weight, 0)).toBe(100)
  })

  it('has the 28 expected objectives in order', () => {
    const ids = domains.flatMap((d) => d.objectives.map((o) => o.id))
    expect(ids).toHaveLength(28)
    expect(ids).toEqual(EXPECTED_IDS)
  })

  it('gives every objective a title and unique, non-empty topics', () => {
    for (const o of domains.flatMap((d) => d.objectives)) {
      expect(o.title.length).toBeGreaterThan(0)
      expect(o.topics.length).toBeGreaterThan(0)
      expect(new Set(o.topics).size).toBe(o.topics.length)
    }
  })
})
