/**
 * npm run validate:content [-- <dir>]
 *
 * Reads every JSON file under content/ (or <dir>), validates it, and prints one
 * line per problem: file, item ID, reason. Exits 1 if there are any.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatIssue, validateContent, type ContentFile } from '../src/lib/content/validate'

/** Every `.json` file under `root`, with paths relative to it. Missing root reads as empty. */
export function readContentDir(root: string): ContentFile[] {
  if (!existsSync(root)) return []
  const files: ContentFile[] = []
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const full = join(entry.parentPath, entry.name)
    const path = relative(root, full).split(sep).join('/')
    try {
      files.push({ path, data: JSON.parse(readFileSync(full, 'utf8')) })
    } catch (e) {
      files.push({ path, parseError: e instanceof Error ? e.message : String(e) })
    }
  }
  return files
}

/** Validate `root` and report to the given streams. Returns the exit code. */
export function run(
  root: string,
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
): number {
  const { issues, counts } = validateContent(readContentDir(root))
  for (const issue of issues) err(formatIssue(issue))
  const summary = `${counts.questions} questions, ${counts.cards} cards in ${counts.decks} decks, ${counts.pbqs} PBQs, ${counts.reads} reads`
  if (issues.length > 0) {
    err(`\n${issues.length} content problem(s) (${summary})`)
    return 1
  }
  out(`Content OK: ${summary}`)
  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = resolve(process.argv[2] ?? fileURLToPath(new URL('../content', import.meta.url)))
  process.exitCode = run(root)
}
