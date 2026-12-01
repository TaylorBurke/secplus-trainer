/** True when the key press is going into a control that takes text. */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true
  if (t instanceof HTMLInputElement) {
    return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(t.type)
  }
  return t.isContentEditable === true
}

/** Buttons and links act on Space/Enter themselves, so those keys are left to them. */
export function isActivatable(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLButtonElement ||
    t instanceof HTMLAnchorElement ||
    (t instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(t.type))
  )
}

/**
 * The guard every shortcut passes: nothing fires while typing, with a
 * browser/OS modifier held (Ctrl, Meta, Alt, which also keeps clear of
 * screen-reader keys), mid-IME composition, or once another handler has
 * claimed the event. Shift is allowed so `?` works.
 */
export function shouldIgnore(e: KeyboardEvent): boolean {
  return (
    e.defaultPrevented ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.isComposing ||
    isTypingTarget(e.target)
  )
}
