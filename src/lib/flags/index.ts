/**
 * Pure helpers for flagged items: finding which content item a flag points
 * at, labels, and the JSON export the owner uses to fix content. No React.
 */

export type FlagItemType = 'question' | 'card' | 'pbq' | 'unknown'

export interface FlagItemInfo {
  type: FlagItemType
  /** Objective such as `3.1`; empty if the item is no longer in the content. */
  objective: string
  /** The question stem, card front or PBQ prompt; empty if unknown. */
  text: string
}

interface Described {
  id: string
  objective: string
}

export interface FlagContent {
  questions: readonly (Described & { stem: string })[]
  cards: readonly (Described & { front: string })[]
  pbqs: readonly (Described & { prompt: string })[]
}

/** Looks an item ID up across questions, cards and PBQs (one ID space). */
export function makeItemLookup(content: FlagContent): (id: string) => FlagItemInfo {
  const index = new Map<string, FlagItemInfo>()
  for (const q of content.questions)
    index.set(q.id, { type: 'question', objective: q.objective, text: q.stem })
  for (const c of content.cards)
    index.set(c.id, { type: 'card', objective: c.objective, text: c.front })
  for (const p of content.pbqs)
    index.set(p.id, { type: 'pbq', objective: p.objective, text: p.prompt })
  return (id) => index.get(id) ?? { type: 'unknown', objective: '', text: '' }
}

export const REASON_LABELS = {
  'wrong-answer': 'Wrong answer',
  unclear: 'Unclear',
  typo: 'Typo',
  other: 'Other',
} as const

export const TYPE_LABELS: Record<FlagItemType, string> = {
  question: 'Question',
  card: 'Card',
  pbq: 'PBQ',
  unknown: 'Removed item',
}

/** The in-app page that shows a flagged item's objective, by item type. */
export function objectiveLink(info: FlagItemInfo): string | undefined {
  if (!info.objective) return undefined
  const o = encodeURIComponent(info.objective)
  if (info.type === 'question') return `/quiz?objective=${o}`
  if (info.type === 'card') return `/cards?objective=${o}`
  return '/pbq'
}

interface FlagLike {
  id: string
  reason: string
  note: string
  createdAt: number
  resolved: boolean
}

export interface FlagExportRow {
  id: string
  type: FlagItemType
  objective: string
  reason: string
  note: string
  createdAt: string
  resolved: boolean
}

/** Rows for the "Export flags" download, oldest flag first. */
export function buildFlagExport(
  flags: readonly FlagLike[],
  lookup: (id: string) => FlagItemInfo,
): FlagExportRow[] {
  return [...flags]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .map((f) => {
      const info = lookup(f.id)
      return {
        id: f.id,
        type: info.type,
        objective: info.objective,
        reason: f.reason,
        note: f.note,
        createdAt: new Date(f.createdAt).toISOString(),
        resolved: f.resolved,
      }
    })
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `secplus-flags-YYYY-MM-DD.json`, using the local date. */
export function flagsFileName(date: Date = new Date()): string {
  return `secplus-flags-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`
}
