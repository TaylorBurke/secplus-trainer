import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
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

/**
 * Touch swipe on the card: left grades "again", right grades "good". Only
 * active while `enabled` (answer shown). Vertical drags are left to the browser
 * (`touch-action: pan-y`) so the page still scrolls. With reduced motion the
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
    touchAction: 'pan-y',
    transform:
      drag && state.direction && !prefersReducedMotion()
        ? `translateX(${Math.round(drag.dx * 0.4)}px)`
        : undefined,
  }

  return { handlers, state, style }
}
