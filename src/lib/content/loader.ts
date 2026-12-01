/**
 * The app's content, bundled at build time from `content/**\/*.json` with
 * Vite's import.meta.glob. Vite-only: Node scripts import ./validate instead.
 *
 *   import { content } from './lib/content/loader'
 *   content.questions.filter((q) => q.objective === '2.4')
 */
import { assembleContent } from './assemble'

const modules = import.meta.glob<unknown>('/content/**/*.json', {
  eager: true,
  import: 'default',
})

export const content = assembleContent(
  Object.fromEntries(
    Object.entries(modules).map(([path, data]) => [path.replace(/^\/content\//, ''), data]),
  ),
)
