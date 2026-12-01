import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  holdShortcuts,
  getShortcutGroups,
  sequenceConflict,
  shortcutsVersion,
  subscribeShortcuts,
} from './registry'

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/** Accessible modal listing every shortcut that applies to the current page. */
export function ShortcutHelp({
  onClose,
  opener,
}: {
  onClose: () => void
  /** Element to refocus on close, captured where the overlay was opened. */
  opener: Element | null
}) {
  useSyncExternalStore(subscribeShortcuts, shortcutsVersion)
  const groups = getShortcutGroups()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // Escape and ? close it wherever focus is; the registry sends keys here while it is open.
    const release = holdShortcuts((e) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault()
        onClose()
      }
    })
    // Keep focus inside the dialog even if something outside grabs it.
    const onFocusIn = (e: FocusEvent) => {
      if (!dialogRef.current?.contains(e.target as Node)) closeRef.current?.focus()
    }
    document.addEventListener('focusin', onFocusIn)
    closeRef.current?.focus()
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      release()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [onClose, opener])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!dialogRef.current?.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        onKeyDown={onKeyDown}
        className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-5 text-text"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="shortcut-help-title" className="text-lg font-bold">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Close
          </button>
        </div>
        {groups.map((g) => (
          <section key={g.title} aria-label={g.title} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-text-muted">{g.title}</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {g.shortcuts.map((s) => {
                const conflict = sequenceConflict(s)
                return (
                  <div key={s.label + s.description} className="contents">
                    <dt>
                      <kbd
                        className={`rounded-md border border-border px-1.5 py-0.5 font-mono text-xs ${
                          conflict ? 'text-text-muted line-through' : ''
                        }`}
                      >
                        {s.label}
                      </kbd>
                    </dt>
                    <dd className={conflict ? 'text-text-muted' : undefined}>
                      {s.description}
                      {conflict && (
                        <span className="block text-xs">
                          Unavailable here: {s.keys.join(', ').toUpperCase()} is used by &ldquo;
                          {conflict.description}&rdquo; on this page.
                        </span>
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </section>
        ))}
        <p className="text-xs text-text-muted">Shortcuts are off while you type in a field.</p>
      </div>
    </div>
  )
}
