import { applyDrop, movePlacement, POOL, zoneOf } from './matchPlacement'

describe('applyDrop', () => {
  it('changes nothing when dropped outside every zone', () => {
    const p = { a: 't1' }
    expect(applyDrop(shape(true), p, 'a', null)).toBe(p)
  })
  it('places on the zone it was dropped on', () => {
    expect(applyDrop(shape(true), {}, 'a', 't2')).toEqual({ a: 't2' })
  })
})

const shape = (multi: boolean) => ({
  items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  targets: [{ id: 't1' }, { id: 't2' }],
  allowMultiplePerTarget: multi,
})

describe('zoneOf', () => {
  it('returns the target for a valid placement', () => {
    expect(zoneOf(shape(true), { a: 't1' }, 'a')).toBe('t1')
  })
  it('falls back to the pool for missing, null, non-string and unknown-target values', () => {
    const s = shape(true)
    expect(zoneOf(s, {}, 'a')).toBe(POOL)
    expect(zoneOf(s, { a: null }, 'a')).toBe(POOL)
    expect(zoneOf(s, { a: 5 }, 'a')).toBe(POOL)
    expect(zoneOf(s, { a: ['t1'] }, 'a')).toBe(POOL)
    expect(zoneOf(s, { a: 'nope' }, 'a')).toBe(POOL)
  })
  it('ignores inherited keys and malformed responses', () => {
    const s = { ...shape(true), items: [{ id: 'constructor' }] }
    expect(zoneOf(s, {}, 'constructor')).toBe(POOL)
    expect(zoneOf(s, undefined, 'constructor')).toBe(POOL)
    expect(zoneOf(s, [], 'constructor')).toBe(POOL)
  })
  it('uses an ID content slugs cannot have', () => {
    expect(POOL).not.toMatch(/^[a-z0-9-]+$/)
  })
})

describe('movePlacement', () => {
  it('places and moves an item', () => {
    expect(movePlacement(shape(true), {}, 'a', 't1')).toEqual({ a: 't1' })
    expect(movePlacement(shape(true), { a: 't1' }, 'a', 't2')).toEqual({ a: 't2' })
  })
  it('returns an item to the pool', () => {
    expect(movePlacement(shape(true), { a: 't1' }, 'a', POOL)).toEqual({ a: null })
  })
  it('returns the same object when nothing changes', () => {
    const p = { a: 't1' }
    expect(movePlacement(shape(true), p, 'a', 't1')).toBe(p)
    expect(movePlacement(shape(true), p, 'b', POOL)).toBe(p)
  })
  it('ignores unknown items and zones', () => {
    const p = { a: 't1' }
    expect(movePlacement(shape(true), p, 'zzz', 't2')).toBe(p)
    expect(movePlacement(shape(true), p, 'a', 'zzz')).toBe(p)
  })
  it('lets several items share a target when allowed', () => {
    expect(movePlacement(shape(true), { a: 't1' }, 'b', 't1')).toEqual({ a: 't1', b: 't1' })
  })
  it('sends the occupant back when a single-slot target is taken', () => {
    expect(movePlacement(shape(false), { a: 't1' }, 'b', 't1')).toEqual({ a: null, b: 't1' })
  })
})
