/**
 * Validate a whole content tree: each file against its schema, then the rules
 * that span files. Pure: the caller reads the files (scripts/validate-content.ts
 * from disk, tests from fixtures) and passes them in.
 */
import type { z } from 'zod'
import { classifyPath } from './files'
import {
  DeckFileSchema,
  ObjectivesFileSchema,
  PbqSchema,
  QuestionSchema,
  ReadSchema,
  READ_ID,
  type ObjectivesFile,
  type Read,
} from './schema'

/** One file under `content/`, already read. */
export type ContentFile =
  | { path: string; data: unknown }
  /** The file could not be parsed as JSON. */
  | { path: string; parseError: string }

export interface ContentIssue {
  /** Path relative to `content/`. */
  file: string
  /** ID of the item at fault, when there is one. */
  id?: string
  message: string
}

export interface ValidationResult {
  issues: ContentIssue[]
  counts: { questions: number; cards: number; decks: number; pbqs: number; reads: number }
}

/** An item that references an objective, with where it came from. */
interface Item {
  file: string
  id: string
  objective: string
  topics?: string[]
}

/** A valid read, with where it came from. */
interface ReadItem {
  file: string
  read: Read
}

/** `['payload', 'items', 0, 'id']` becomes `payload.items[0].id`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = ''
  for (const p of path) {
    if (typeof p === 'number') out += `[${p}]`
    else out += out ? `.${String(p)}` : String(p)
  }
  return out
}

function zodIssues(
  file: string,
  error: z.ZodError,
  idAt: (path: readonly PropertyKey[]) => { id?: string; rest: readonly PropertyKey[] },
): ContentIssue[] {
  return error.issues.map((issue) => {
    const { id, rest } = idAt(issue.path)
    const where = formatPath(rest)
    return { file, id, message: where ? `${where}: ${issue.message}` : issue.message }
  })
}

function idOf(value: unknown): string | undefined {
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return value.id
  }
  return undefined
}

export function validateContent(files: readonly ContentFile[]): ValidationResult {
  const issues: ContentIssue[] = []
  const items: Item[] = []
  const reads: ReadItem[] = []
  const counts = { questions: 0, cards: 0, decks: 0, pbqs: 0, reads: 0 }
  /** Topics per objective ID, from objectives.json (salvaged if it is invalid). */
  let topicsByObjective: Map<string, Set<string>> | undefined
  let objectivesPresent = false

  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path))
  for (const f of sorted) {
    const where = classifyPath(f.path)
    if (!where) {
      issues.push({
        file: f.path,
        message:
          'unexpected file: content JSON goes in objectives.json, questions/**, cards/<deck>.json, pbqs/<id>.json or reads/<id>.json',
      })
      continue
    }
    if (where.kind === 'objectives') objectivesPresent = true
    if ('parseError' in f) {
      issues.push({ file: f.path, message: `invalid JSON: ${f.parseError}` })
      continue
    }
    const data = f.data

    switch (where.kind) {
      case 'objectives': {
        const r = ObjectivesFileSchema.safeParse(data)
        if (r.success) {
          topicsByObjective = objectiveTopics(r.data)
        } else {
          issues.push(...zodIssues(f.path, r.error, (rest) => ({ rest })))
          // Keep checking the other files against whatever objectives are readable.
          topicsByObjective = salvageObjectiveTopics(data)
        }
        break
      }

      case 'questions': {
        if (!Array.isArray(data)) {
          issues.push({ file: f.path, message: 'a question file must be a JSON array' })
          break
        }
        // Parse one question at a time so one bad question doesn't hide the rest.
        data.forEach((raw, i) => {
          counts.questions++
          const r = QuestionSchema.safeParse(raw)
          if (r.success) {
            items.push({ file: f.path, ...r.data })
          } else {
            const id = idOf(raw)
            issues.push(
              ...zodIssues(f.path, r.error, (rest) => ({
                id,
                rest: id ? rest : [i, ...rest],
              })),
            )
            if (id) items.push({ file: f.path, id, objective: '' })
          }
        })
        break
      }

      case 'deck': {
        counts.decks++
        const r = DeckFileSchema.safeParse(data)
        const cards: unknown[] =
          data && typeof data === 'object' && 'cards' in data && Array.isArray(data.cards)
            ? data.cards
            : []
        counts.cards += cards.length
        if (r.success) {
          if (r.data.deck !== where.stem) {
            issues.push({
              file: f.path,
              message: `deck "${r.data.deck}" must match the file name "${where.stem}.json"`,
            })
          }
          for (const c of r.data.cards) items.push({ file: f.path, ...c })
        } else {
          issues.push(
            ...zodIssues(f.path, r.error, (path) => {
              if (path[0] === 'cards' && typeof path[1] === 'number') {
                const id = idOf(cards[path[1]])
                if (id) return { id, rest: path.slice(2) }
              }
              return { rest: path }
            }),
          )
          for (const c of cards) {
            const id = idOf(c)
            if (id) items.push({ file: f.path, id, objective: '' })
          }
        }
        break
      }

      case 'pbq': {
        counts.pbqs++
        const r = PbqSchema.safeParse(data)
        const id = idOf(data)
        if (r.success) {
          if (r.data.id !== where.stem) {
            issues.push({
              file: f.path,
              id,
              message: `ID must match the file name "${where.stem}.json"`,
            })
          }
          items.push({ file: f.path, ...r.data })
        } else {
          issues.push(...zodIssues(f.path, r.error, (rest) => ({ id, rest })))
          if (id) items.push({ file: f.path, id, objective: '' })
        }
        break
      }

      case 'read': {
        counts.reads++
        const r = ReadSchema.safeParse(data)
        const id = idOf(data)
        if (r.success) {
          if (r.data.id !== where.stem) {
            issues.push({
              file: f.path,
              id,
              message: `ID must match the file name "${where.stem}.json"`,
            })
          }
          reads.push({ file: f.path, read: r.data })
        } else {
          issues.push(...zodIssues(f.path, r.error, (rest) => ({ id, rest })))
        }
        // Objectives are checked below, from `reads`; '' skips the single-objective check.
        if (id) items.push({ file: f.path, id, objective: '' })
        break
      }
    }
  }

  issues.push(...checkSeries(reads))

  // Globally unique IDs, across every file and kind.
  const firstSeen = new Map<string, string>()
  for (const item of items) {
    const prev = firstSeen.get(item.id)
    if (prev === undefined) firstSeen.set(item.id, item.file)
    else {
      issues.push({
        file: item.file,
        id: item.id,
        message: `duplicate ID (first used in ${prev})`,
      })
    }
  }

  // Objectives and topics. Items that failed their schema have objective ''
  // and were already reported.
  const checkable = [
    ...items
      .filter((i) => i.objective !== '')
      .map((i) => ({ file: i.file, id: i.id, objectives: [i.objective], topics: i.topics })),
    ...reads.map(({ file, read }) => ({
      file,
      id: read.id,
      objectives: read.objectives,
      topics: read.topics,
    })),
  ]
  if (!objectivesPresent) {
    if (checkable.length > 0) {
      issues.push({
        file: 'objectives.json',
        message: `missing: ${checkable.length} item(s) reference objectives that cannot be checked`,
      })
    }
  } else if (!topicsByObjective?.size) {
    if (checkable.length > 0) {
      issues.push({
        file: 'objectives.json',
        message: `has no readable objectives, so objective and topic checks were skipped for ${checkable.length} item(s)`,
      })
    }
  } else {
    for (const item of checkable) {
      const known = new Set<string>()
      let missing = false
      for (const o of item.objectives) {
        const topics = topicsByObjective.get(o)
        if (!topics) {
          missing = true
          issues.push({
            file: item.file,
            id: item.id,
            message: `objective ${o} is not in objectives.json`,
          })
        } else for (const t of topics) known.add(t)
      }
      if (missing) continue
      const which =
        item.objectives.length === 1
          ? `objective ${item.objectives[0]}`
          : `any of objectives ${item.objectives.join(', ')}`
      for (const t of item.topics ?? []) {
        if (!known.has(t)) {
          issues.push({
            file: item.file,
            id: item.id,
            message: `topic "${t}" is not a topic of ${which}`,
          })
        }
      }
    }
  }

  return { issues, counts }
}

/**
 * Rules for multi-part reads: each series numbers its parts 1..n with no gaps
 * or repeats, every part has the same series title, and ID order follows part
 * order (so the curated reading order reads the parts in sequence).
 */
function checkSeries(reads: readonly ReadItem[]): ContentIssue[] {
  const issues: ContentIssue[] = []
  const bySeries = new Map<string, ReadItem[]>()
  for (const r of reads) {
    const s = r.read.series
    if (!s) continue
    bySeries.set(s.id, [...(bySeries.get(s.id) ?? []), r])
  }
  for (const [series, parts] of bySeries) {
    const first = parts[0]
    const title = first.read.series!.title
    for (const p of parts) {
      if (p.read.series!.title !== title) {
        issues.push({
          file: p.file,
          id: p.read.id,
          message: `series "${series}" title "${p.read.series!.title}" differs from "${title}" in ${first.file}`,
        })
      }
    }
    const byPart = [...parts].sort((a, b) => a.read.series!.part - b.read.series!.part)
    byPart.forEach((p, i) => {
      const part = p.read.series!.part
      if (part !== i + 1) {
        issues.push({
          file: p.file,
          id: p.read.id,
          message: `series "${series}" parts must run 1 to ${parts.length} with no gaps or repeats (found part ${part} at position ${i + 1})`,
        })
      }
      const prev = byPart[i - 1]
      if (prev && readNumber(prev.read.id) > readNumber(p.read.id)) {
        issues.push({
          file: p.file,
          id: p.read.id,
          message: `series "${series}" part ${part} must have a higher ID number than part ${prev.read.series!.part} (${prev.read.id})`,
        })
      }
    })
  }
  return issues
}

const readNumber = (id: string): number => Number(READ_ID.exec(id)?.[1] ?? 0)

function objectiveTopics(file: ObjectivesFile): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const d of file.domains) {
    for (const o of d.objectives) map.set(o.id, new Set(o.topics))
  }
  return map
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Best-effort objectives from an objectives.json that failed its schema: every
 * objective with a string ID, and whichever of its topics are strings.
 */
function salvageObjectiveTopics(raw: unknown): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  const domains = isRecord(raw) && Array.isArray(raw.domains) ? raw.domains : []
  for (const d of domains) {
    const objectives = isRecord(d) && Array.isArray(d.objectives) ? d.objectives : []
    for (const o of objectives) {
      if (!isRecord(o) || typeof o.id !== 'string') continue
      const topics = Array.isArray(o.topics) ? o.topics : []
      map.set(
        o.id,
        new Set(topics.filter((t): t is string => typeof t === 'string').map((t) => t.trim())),
      )
    }
  }
  return map
}

/** One line per issue: `questions/d2.json  q-2.4-007  answers[0]: ...`. */
export function formatIssue(issue: ContentIssue): string {
  return [`content/${issue.file}`, issue.id, issue.message].filter(Boolean).join('  ')
}
