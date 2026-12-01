import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { NAV_SHORTCUTS } from './nav'
import { ShortcutHelp } from './ShortcutHelp'
import { GLOBAL_TITLE, type Shortcut } from './registry'
import { useShortcuts } from './useShortcuts'

/** Global navigation (`g` then a letter) and the `?` help overlay. Render once, inside the router. */
export function GlobalShortcuts() {
  const navigate = useNavigate()
  const [helpOpen, setHelpOpen] = useState(false)

  const shortcuts: Shortcut[] = [
    ...NAV_SHORTCUTS.map((n): Shortcut => ({
      keys: [n.key],
      after: 'g',
      label: `g then ${n.key}`,
      description: `Go to ${n.name}`,
      run: () => void navigate(n.to),
    })),
    {
      keys: ['?'],
      label: '?',
      description: 'Show this list of shortcuts',
      run: () => setHelpOpen(true),
    },
  ]
  useShortcuts(GLOBAL_TITLE, shortcuts)

  return helpOpen ? <ShortcutHelp onClose={() => setHelpOpen(false)} /> : null
}
