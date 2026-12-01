import type { CardGrade } from './scheduler'

/** How far (px) a horizontal drag must go to count as a grade. */
export const SWIPE_THRESHOLD = 80
/** The drag must be at least this many times wider than it is tall, so scrolling is never read as a swipe. */
export const SWIPE_DOMINANCE = 1.5

export type SwipeDirection = 'left' | 'right'

/** Swiping left grades "again", right grades "good". */
export const SWIPE_GRADE: Record<SwipeDirection, CardGrade> = { left: 'again', right: 'good' }

/** The direction a drag is heading, once it is clearly horizontal; otherwise undefined. */
export function swipeDirection(dx: number, dy: number): SwipeDirection | undefined {
  if (dx === 0 || Math.abs(dx) < Math.abs(dy) * SWIPE_DOMINANCE) return undefined
  return dx < 0 ? 'left' : 'right'
}

/** The grade a finished drag commits, or undefined if it was too short or not horizontal. */
export function resolveSwipe(
  dx: number,
  dy: number,
  threshold = SWIPE_THRESHOLD,
): CardGrade | undefined {
  const dir = swipeDirection(dx, dy)
  if (!dir || Math.abs(dx) < threshold) return undefined
  return SWIPE_GRADE[dir]
}

/** 0 to 1: how close a drag is to committing, for fading the hint in. */
export function swipeProgress(dx: number, dy: number, threshold = SWIPE_THRESHOLD): number {
  if (!swipeDirection(dx, dy)) return 0
  return Math.min(1, Math.abs(dx) / threshold)
}
