import { percent } from './format'

describe('percent', () => {
  it('rounds to a whole percentage', () => {
    expect(percent(0)).toBe('0%')
    expect(percent(0.75)).toBe('75%')
    expect(percent(2 / 3)).toBe('67%')
    expect(percent(1)).toBe('100%')
  })

  it('never shows 100% for a score that is not perfect', () => {
    expect(percent(199 / 200)).toBe('99%')
    expect(percent(0.9999)).toBe('99%')
  })
})
