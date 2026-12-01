import { isActivatable, shouldIgnore } from './guard'

export interface Shortcut {
  /** `KeyboardEvent.key` values that trigger it (letters match either case). */
  keys: string[]
  /** What the help overlay shows, for example "1 to 6" or "g then h". */
  label: string
  description: string
  /** Called with the pressed key. */
  run: (key: string, e: KeyboardEvent) => void
  /** Second key of a sequence: only fires right after this key was pressed. */
  after?: string
  /** False while the action does not apply; it stays listed in the overlay. */
  when?: boolean
  /** Skip when a button or link has focus, so it keeps its own Space/Enter. */
  yieldToFocused?: boolean
  /** Also fire on auto-repeat. Off by default. */
  repeat?: boolean
}

interface Entry {
  title: string
  ref: { current: Shortcut[] }
}

export const GLOBAL_TITLE = 'Everywhere'
const SEQUENCE_MS = 1500

let entries: Entry[] = []
let version = 0
const modals: ((e: KeyboardEvent) => void)[] = []
let pending: { key: string; timer: ReturnType<typeof setTimeout> } | null = null
const listeners = new Set<() => void>()
let installed = false

const norm = (k: string) => (k.length === 1 ? k.toLowerCase() : k)
// Sequences match the exact key (lowercase, as the help text shows); other shortcuts ignore case.
const matches = (s: Shortcut, key: string) =>
  s.keys.some((k) => (s.after ? k === key : norm(k) === norm(key)))

function emit() {
  version++
  listeners.forEach((l) => l())
}

function clearPending() {
  if (pending) clearTimeout(pending.timer)
  pending = null
}

const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta']

function onKeyDown(e: KeyboardEvent) {
  // A bare modifier press (the Shift of `?`, say) must not break a pending sequence.
  if (MODIFIER_KEYS.includes(e.key)) return
  if (modals.length > 0) {
    // Only the topmost modal sees keys; everything behind it is off.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented && !e.isComposing)
      modals[modals.length - 1](e)
    return
  }
  if (shouldIgnore(e)) return
  const key = e.key
  const all = entries.flatMap((en) => en.ref.current).filter((s) => s.when !== false)
  const usable = (s: Shortcut) =>
    matches(s, key) &&
    (!e.repeat || s.repeat === true) &&
    !(s.yieldToFocused && isActivatable(e.target))

  if (pending) {
    const prefix = pending.key
    clearPending()
    // A page binding for this key wins over completing the sequence.
    const claimed = all.some((s) => !s.after && usable(s))
    const hit = claimed ? undefined : all.find((s) => s.after === prefix && usable(s))
    if (hit) {
      e.preventDefault()
      hit.run(key, e)
      return
    }
  }
  // The first key of a sequence is not claimed, so it still works on its own.
  if (!e.repeat && all.some((s) => s.after === key)) {
    pending = { key, timer: setTimeout(clearPending, SEQUENCE_MS) }
  }
  // Later registrations (the page) are asked before earlier ones.
  for (let i = all.length - 1; i >= 0; i--) {
    const s = all[i]
    if (!s.after && usable(s)) {
      e.preventDefault()
      s.run(key, e)
      return
    }
  }
}

function install() {
  if (installed) return
  installed = true
  window.addEventListener('keydown', onKeyDown)
}

function uninstall() {
  installed = false
  window.removeEventListener('keydown', onKeyDown)
  clearPending()
}

/** Add a titled group of shortcuts. Returns the function that removes it. */
export function registerShortcuts(title: string, ref: { current: Shortcut[] }): () => void {
  const entry: Entry = { title, ref }
  entries = [...entries, entry]
  install()
  emit()
  return () => {
    entries = entries.filter((x) => x !== entry)
    if (entries.length === 0 && modals.length === 0) uninstall()
    emit()
  }
}

/**
 * Switch every shortcut off while a modal is open. The optional handler gets
 * each key press instead (for the modal's own Escape and the like). Returns
 * the release function.
 */
export function holdShortcuts(onKey: (e: KeyboardEvent) => void = () => {}): () => void {
  modals.push(onKey)
  clearPending()
  install()
  return () => {
    const i = modals.lastIndexOf(onKey)
    if (i >= 0) modals.splice(i, 1)
    if (entries.length === 0 && modals.length === 0) uninstall()
  }
}

export interface ShortcutGroup {
  title: string
  shortcuts: Shortcut[]
}

/** The registered groups, the current page first and the global group last. */
export function getShortcutGroups(): ShortcutGroup[] {
  return entries
    .map((en) => ({ title: en.title, shortcuts: en.ref.current }))
    .filter((g) => g.shortcuts.length > 0)
    .reverse()
    .sort((a, b) => Number(a.title === GLOBAL_TITLE) - Number(b.title === GLOBAL_TITLE))
}

/**
 * The page shortcut that takes a sequence's second key right now (a quiz's A to F
 * versus `g then c`), or undefined when the sequence works. Mirrors `onKeyDown`,
 * where a page binding for the key wins over completing the sequence.
 */
export function sequenceConflict(s: Shortcut): Shortcut | undefined {
  if (!s.after) return undefined
  return entries
    .flatMap((en) => en.ref.current)
    .find((o) => !o.after && o.when !== false && s.keys.some((k) => matches(o, k)))
}

export function subscribeShortcuts(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export const shortcutsVersion = () => version
