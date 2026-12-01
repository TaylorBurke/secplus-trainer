import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  resolveSwipe,
  swipeDirection,
  swipeProgress,
  type CardGrade,
  type SwipeDirection,
} from '../../lib/cards'

export interface SwipeState {
  direction?: SwipeDirection
  progress: number
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const ANY_COARSE = '(any-pointer: coarse)'

/** Whether the device has any touch input (a laptop with a touch screen included), so the swipe hint is worth showing. */
export function useCoarsePointer(): boolean {
  const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  const query = () =>
    (hasMatchMedia && window.matchMedia(ANY_COARSE).matches) ||
    (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0)
  const [coarse, setCoarse] = useState(query)
  useEffect(() => {
    if (!hasMatchMedia) return
    const mq = window.matchMedia(ANY_COARSE)
    const onChange = () => setCoarse(mq.matches || navigator.maxTouchPoints > 0)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [hasMatchMedia])
  return coarse
}

/**
 * Touch swipe on the card: left grades "again", right grades "good". Only
 * active while `enabled` (answer shown). Vertical drags are left to the browser
 * (`touch-action: pan-y pinch-zoom`) so the page still scrolls. With reduced motion the
 * card does not move; the hint still shows. Only touch pointers swipe: a pen
 * or mouse never grades (they have the buttons and keys).
 */
export function useSwipeGrade(enabled: boolean, onGrade: (g: CardGrade) => void) {
  const start = useRef<{ x: number; y: number; id: number }>(undefined)
  const [drag, setDrag] = useState<{ dx: number; dy: number }>()

  const reset = () => {
    start.current = undefined
    setDrag(undefined)
  }

  const handlers = {
    onPointerDown: (e: PointerEvent) => {
      if (!enabled || e.pointerType !== 'touch') return
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
      // Own the gesture so it keeps reporting if the finger leaves the card.
      const target = e.currentTarget as Element
      if (typeof target.setPointerCapture === 'function') {
        try {
          target.setPointerCapture(e.pointerId)
        } catch {
          // The pointer may already be gone; the swipe then simply does not start.
        }
      }
    },
    onPointerMove: (e: PointerEvent) => {
      const s = start.current
      if (!s || s.id !== e.pointerId) return
      setDrag({ dx: e.clientX - s.x, dy: e.clientY - s.y })
    },
    onPointerUp: (e: PointerEvent) => {
      const s = start.current
      if (!s || s.id !== e.pointerId) return
      const grade = resolveSwipe(e.clientX - s.x, e.clientY - s.y)
      reset()
      // Re-check: the card may have been graded, undone or locked mid-drag.
      if (grade && enabled) onGrade(grade)
    },
    onPointerCancel: reset,
  }

  const state: SwipeState = drag
    ? { direction: swipeDirection(drag.dx, drag.dy), progress: swipeProgress(drag.dx, drag.dy) }
    : { progress: 0 }

  const style: CSSProperties = {
    // Only while swiping is on: before the answer is shown the card leaves pinch-zoom (and everything else) alone.
    touchAction: enabled ? 'pan-y pinch-zoom' : undefined,
    transform:
      drag && state.direction && !prefersReducedMotion()
        ? `translateX(${Math.round(drag.dx * 0.4)}px)`
        : undefined,
  }

  return { handlers, state, style }
}
