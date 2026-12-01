import { useEffect, useRef } from 'react'
import { registerShortcuts, type Shortcut } from './registry'

/**
 * Register a titled group of keyboard shortcuts while `enabled`. Handlers may
 * close over fresh state each render; the group itself registers once.
 */
export function useShortcuts(title: string, shortcuts: Shortcut[], enabled = true) {
  const ref = useRef(shortcuts)
  useEffect(() => {
    ref.current = shortcuts
  })
  useEffect(() => {
    if (!enabled) return
    return registerShortcuts(title, ref)
  }, [title, enabled])
}
