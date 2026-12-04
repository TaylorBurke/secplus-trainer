/**
 * Where each kind of content lives under `content/`. Shared by the validator
 * and the app loader. No Zod here, so the app bundle does not pull it in.
 */

export type ContentKind = 'objectives' | 'questions' | 'deck' | 'pbq' | 'read'

export interface ClassifiedPath {
  kind: ContentKind
  /** File name without `.json`: the deck name for decks, the ID for PBQs and reads. */
  stem: string
}

/**
 * Classify a path relative to `content/` (forward slashes). Returns null for a
 * JSON file in a place the app does not read.
 *
 * - `objectives.json`
 * - `questions/**\/*.json` (any depth, so writers can split files freely)
 * - `cards/<deck>.json`
 * - `pbqs/<id>.json`
 * - `reads/<id>.json`
 */
export function classifyPath(path: string): ClassifiedPath | null {
  const parts = path.split('/')
  const file = parts[parts.length - 1]
  if (!file.endsWith('.json')) return null
  const stem = file.slice(0, -'.json'.length)
  if (path === 'objectives.json') return { kind: 'objectives', stem }
  if (parts[0] === 'questions' && parts.length >= 2) return { kind: 'questions', stem }
  if (parts[0] === 'cards' && parts.length === 2) return { kind: 'deck', stem }
  if (parts[0] === 'pbqs' && parts.length === 2) return { kind: 'pbq', stem }
  if (parts[0] === 'reads' && parts.length === 2) return { kind: 'read', stem }
  return null
}
