/**
 * Word counts for reads. No Zod here: the app imports this for the
 * "N min read" label, and the schema uses it for the length check.
 */

/** Reading speed used for the "N min read" estimate. */
export const READ_WORDS_PER_MINUTE = 200

/** Words in a piece of text, ignoring `**` emphasis markers. */
export function countWords(s: string): number {
  return s.replace(/\*\*/g, ' ').split(/\s+/).filter(Boolean).length
}

type Block =
  | { type: 'heading' | 'paragraph'; text: string }
  | { type: 'list'; items: readonly string[] }
  | { type: 'callout'; label: string; text: string }

/** Words in a read's body: every heading, paragraph, list item and callout. */
export function readWordCount(body: readonly Block[]): number {
  let n = 0
  for (const b of body) {
    if (b.type === 'list') for (const item of b.items) n += countWords(item)
    else if (b.type === 'callout') n += countWords(b.label) + countWords(b.text)
    else n += countWords(b.text)
  }
  return n
}

/** Whole minutes to read `words`, at least 1. */
export function readMinutes(words: number): number {
  return Math.max(1, Math.round(words / READ_WORDS_PER_MINUTE))
}
