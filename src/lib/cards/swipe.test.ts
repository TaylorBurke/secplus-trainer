import { describe, expect, it } from 'vitest'
import { resolveSwipe, swipeDirection, swipeProgress, SWIPE_THRESHOLD } from './swipe'

describe('swipe', () => {
  it('grades a long left drag again and a long right drag good', () => {
    expect(resolveSwipe(-SWIPE_THRESHOLD, 0)).toBe('again')
    expect(resolveSwipe(SWIPE_THRESHOLD + 40, 10)).toBe('good')
  })

  it('ignores short drags', () => {
    expect(resolveSwipe(SWIPE_THRESHOLD - 1, 0)).toBeUndefined()
    expect(resolveSwipe(0, 0)).toBeUndefined()
  })

  it('ignores mostly vertical drags (scrolling)', () => {
    expect(resolveSwipe(120, 100)).toBeUndefined()
    expect(resolveSwipe(-200, 180)).toBeUndefined()
    expect(swipeDirection(30, 40)).toBeUndefined()
  })

  it('reports direction and progress', () => {
    expect(swipeDirection(-20, 2)).toBe('left')
    expect(swipeDirection(20, 2)).toBe('right')
    expect(swipeProgress(40, 0)).toBeCloseTo(0.5)
    expect(swipeProgress(-400, 0)).toBe(1)
    expect(swipeProgress(10, 50)).toBe(0)
  })
})
