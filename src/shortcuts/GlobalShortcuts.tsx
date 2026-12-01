import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { NAV_SHORTCUTS } from './nav'
import { ShortcutHelp } from './ShortcutHelp'
import { GLOBAL_TITLE, type Shortcut } from './registry'
import { useShortcuts } from './useShortcuts'

/** Global navigation (`g` then a letter) and the `?` help overlay. Render once, inside the router. */
export function GlobalShortcuts() {
  const navigate = useNavigate()
  const [opener, setOpener] = useState<{ el: Element | null } | null>(null)
  const close = useCallback(() => setOpener(null), [])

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
      run: () => setOpener({ el: document.activeElement }),
    },
  ]
  useShortcuts(GLOBAL_TITLE, shortcuts)

  return opener ? <ShortcutHelp onClose={close} opener={opener.el} /> : null
}
