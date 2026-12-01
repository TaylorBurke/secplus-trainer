import { useShortcuts } from './useShortcuts'
import type { Shortcut } from './registry'

/**
 * Registration point for performance-based question pages (#14). They call
 * this with their own bindings and show up in the "?" overlay and key
 * dispatch with the same input, modifier and repeat guard as everything else.
 */
export function usePbqShortcuts(shortcuts: Shortcut[], enabled = true) {
  useShortcuts('Performance-based questions', shortcuts, enabled)
}
