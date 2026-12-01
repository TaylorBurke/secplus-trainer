import { useShortcuts } from '../../shortcuts'

export interface ReviewShortcuts {
  /** Space: show the answer. Only called while the answer is hidden. */
  onReveal: () => void
  /** 1 to 4: grade by position (1 = again). Only called while the answer is shown. */
  onGrade: (index: number) => void
  /** U: undo the last grade. Only called while `canUndo`. */
  onUndo?: () => void
  canUndo?: boolean
  /** False when the session is done or empty: Space is then left alone. Defaults to true. */
  canReveal?: boolean
}

/**
 * Keyboard shortcuts for a review session, registered with the shared
 * shortcut system. A focused button keeps its own Space behaviour, so only
 * the number keys and U are claimed there.
 */
export function useReviewShortcuts(revealed: boolean, handlers: ReviewShortcuts) {
  useShortcuts('Flashcard review', [
    {
      keys: [' '],
      label: 'Space',
      description: 'Show the answer',
      when: !revealed && handlers.canReveal !== false,
      yieldToFocused: true,
      run: () => handlers.onReveal(),
    },
    {
      keys: ['1', '2', '3', '4'],
      label: '1 to 4',
      description: 'Grade the card: 1 Again, 2 Hard, 3 Good, 4 Easy (after showing the answer)',
      when: revealed,
      run: (key) => handlers.onGrade(Number(key) - 1),
    },
    {
      keys: ['u'],
      label: 'U',
      description: 'Undo the last grade',
      when: handlers.canUndo === true && handlers.onUndo !== undefined,
      run: () => handlers.onUndo?.(),
    },
  ])
}
