/**
 * Turn the raw JSON files under `content/` into typed collections for the app.
 * The data is trusted here: `npm run validate:content` checks it in CI and
 * before every build, so this only sorts it into place. Type-only schema
 * imports keep Zod out of the app bundle.
 */
import { classifyPath } from './files'
import type { Card, DeckFile, ObjectivesFile, Pbq, Question, Read } from './schema'

export interface Deck {
  deck: string
  title: string
  cards: Card[]
}

export interface Content {
  /** Null until `content/objectives.json` exists. */
  objectives: ObjectivesFile | null
  questions: Question[]
  decks: Deck[]
  /** Every card from every deck. */
  cards: Card[]
  pbqs: Pbq[]
  /** Case-study reads, in curated reading order (by ID). */
  reads: Read[]
}

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)

/** Build the content collections from files keyed by path relative to `content/`. */
export function assembleContent(files: Record<string, unknown>): Content {
  const content: Content = {
    objectives: null,
    questions: [],
    decks: [],
    cards: [],
    pbqs: [],
    reads: [],
  }
  for (const [path, data] of Object.entries(files)) {
    switch (classifyPath(path)?.kind) {
      case 'objectives':
        content.objectives = data as ObjectivesFile
        break
      case 'questions':
        content.questions.push(...(data as Question[]))
        break
      case 'deck': {
        const deck = data as DeckFile
        content.decks.push(deck)
        content.cards.push(...deck.cards)
        break
      }
      case 'pbq':
        content.pbqs.push(data as Pbq)
        break
      case 'read':
        content.reads.push(data as Read)
        break
    }
  }
  content.questions.sort(byId)
  content.decks.sort((a, b) => a.deck.localeCompare(b.deck))
  content.cards.sort(byId)
  content.pbqs.sort(byId)
  content.reads.sort(byId)
  return content
}

/**
 * Build content from an eager `import.meta.glob` result, whose keys are
 * root-relative paths such as `/content/questions/a.json`.
 */
export function assembleFromGlob(modules: Record<string, unknown>, root = '/content/'): Content {
  return assembleContent(
    Object.fromEntries(
      Object.entries(modules)
        .filter(([path]) => path.startsWith(root))
        .map(([path, data]) => [path.slice(root.length), data]),
    ),
  )
}
