import { createRng, hashSeed, mulberry32, randomInt, shuffle } from './random'

describe('seeded rng', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createRng(42)
    const b = createRng(42)
    const seqA = Array.from({ length: 20 }, a)
    expect(Array.from({ length: 20 }, b)).toEqual(seqA)
  })

  it('differs between seeds', () => {
    expect(createRng(1)()).not.toBe(createRng(2)())
    expect(createRng('a')()).not.toBe(createRng('b')())
  })

  it('hashes string seeds stably', () => {
    expect(hashSeed('2026-12-01')).toBe(hashSeed('2026-12-01'))
    expect(createRng('x')()).toBe(mulberry32(hashSeed('x'))())
  })

  it('stays in [0, 1)', () => {
    const rng = createRng(7)
    for (let i = 0; i < 10_000; i++) {
      const v = rng()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})

describe('randomInt', () => {
  it('clamps an rng that returns 1', () => {
    expect(randomInt(5, () => 1)).toBe(4)
    expect(randomInt(5, () => 0)).toBe(0)
  })
})

describe('shuffle', () => {
  const items = Array.from({ length: 30 }, (_, i) => i)

  it('returns a permutation and leaves the input alone', () => {
    const copy = items.slice()
    const out = shuffle(items, createRng(3))
    expect(items).toEqual(copy)
    expect(out).not.toBe(items)
    expect(out.slice().sort((a, b) => a - b)).toEqual(items)
    expect(out).not.toEqual(items)
  })

  it('is deterministic for a seed', () => {
    expect(shuffle(items, createRng(9))).toEqual(shuffle(items, createRng(9)))
    expect(shuffle(items, createRng(9))).not.toEqual(shuffle(items, createRng(10)))
  })

  it('handles empty and single lists', () => {
    expect(shuffle([], createRng(1))).toEqual([])
    expect(shuffle(['a'], createRng(1))).toEqual(['a'])
  })

  it('puts each item in each position about equally often', () => {
    const rng = createRng(123)
    const counts = [0, 0, 0, 0]
    const runs = 40_000
    for (let i = 0; i < runs; i++) counts[shuffle([0, 1, 2, 3], rng).indexOf(0)]++
    for (const c of counts) expect(Math.abs(c / runs - 0.25)).toBeLessThan(0.015)
  })
})
