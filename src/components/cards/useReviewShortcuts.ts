import { useEffect, useRef } from 'react'

export interface ReviewShortcuts {
  /** Space: show the answer. Only called while the answer is hidden. */
  onReveal: () => void
  /** 1 to 4: grade by position (1 = again). Only called while the answer is shown. */
  onGrade: (index: number) => void
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

/**
 * Keyboard shortcuts for a review session. A focused button keeps its own
 * Space/Enter behaviour, so only the number keys are claimed there.
 */
export function useReviewShortcuts(revealed: boolean, handlers: ReviewShortcuts) {
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      if (e.key === ' ' && !revealed) {
        if (e.target instanceof HTMLElement && ['BUTTON', 'A'].includes(e.target.tagName)) return
        e.preventDefault()
        ref.current.onReveal()
      } else if (revealed && e.key >= '1' && e.key <= '4' && !e.repeat) {
        e.preventDefault()
        ref.current.onGrade(Number(e.key) - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [revealed])
}
