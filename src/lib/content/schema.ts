/**
 * Zod schemas for everything under `content/`. Types are inferred from these
 * schemas; never hand-write a duplicate type. Rules that span several files
 * (unique IDs, objectives that exist, topics that belong to an objective, file
 * names) live in validate.ts. See content/README.md for the authoring guide.
 */
import { z } from 'zod'
import { readWordCount } from './words'

// ---------------------------------------------------------------------------
// ID conventions
// ---------------------------------------------------------------------------

/** Objective ID such as `2.4`: domain number, dot, objective number. */
export const OBJECTIVE_ID = /^[1-9]\.[1-9][0-9]?$/
/** Domain ID such as `2`. */
export const DOMAIN_ID = /^[1-9]$/
/** Lowercase kebab-case slug: deck names and IDs inside PBQ payloads. */
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Question ID `q-<objective>-<nnn>`, e.g. `q-2.4-007`. */
export const QUESTION_ID = /^q-([1-9]\.[1-9][0-9]?)-([0-9]{3})$/
/** Card ID `c-<deck>-<nnn>`, e.g. `c-ports-012`. */
export const CARD_ID = /^c-([a-z0-9]+(?:-[a-z0-9]+)*)-([0-9]{3})$/
/** PBQ ID `pbq-<type>-<nnn>`, e.g. `pbq-log-analysis-003`. */
export const PBQ_ID = /^pbq-(match|ordering|log-analysis|config-fill)-([0-9]{3})$/
/** Read ID `read-<nnn>`, e.g. `read-004`. Number order is the curated reading order. */
export const READ_ID = /^read-([0-9]{3})$/

export const PBQ_TYPES = ['match', 'ordering', 'log-analysis', 'config-fill'] as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const text = z.string().trim().min(1, 'must not be empty')
const slug = z
  .string()
  .regex(SLUG, 'must be lowercase kebab-case (a-z, 0-9, -)')
  // Names like "constructor" exist on every object, so lookups by ID would
  // find them on objects that never set them.
  .refine((s) => !(s in Object.prototype), 'is a reserved name')
const objectiveId = z.string().regex(OBJECTIVE_ID, 'must look like "2.4"')

/** Normalise text for duplicate checks: trim, collapse spaces, case-fold. */
export function normaliseText(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** `obj[key]` if `obj` has that key itself, never one inherited from Object.prototype. */
export function own<T>(obj: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(obj, key) ? obj[key] : undefined
}

/** Indexes of entries that repeat an earlier entry, after `key` is applied. */
function repeats<T>(values: readonly T[], key: (v: T) => unknown = (v) => v): number[] {
  const seen = new Set<unknown>()
  const out: number[] = []
  values.forEach((v, i) => {
    const k = key(v)
    if (seen.has(k)) out.push(i)
    seen.add(k)
  })
  return out
}

/** Optional list of key topics; each must be one of the objective's topics. */
const topics = z
  .array(text)
  .min(1)
  .superRefine((list, ctx) => {
    for (const i of repeats(list)) {
      ctx.addIssue({ code: 'custom', path: [i], message: `duplicate topic "${list[i]}"` })
    }
  })
  .optional()

// ---------------------------------------------------------------------------
// Objectives
// ---------------------------------------------------------------------------

export const ObjectiveSchema = z.strictObject({
  id: objectiveId,
  title: text,
  /** Key topics for the objective; content `topics` must come from this list. */
  topics: z.array(text).min(1),
})

export const DomainSchema = z
  .strictObject({
    id: z.string().regex(DOMAIN_ID, 'must be a single digit such as "2"'),
    title: text,
    /** Exam weight in percent. All domain weights sum to 100. */
    weight: z.number().int().positive().max(100),
    objectives: z.array(ObjectiveSchema).min(1),
  })
  .superRefine((d, ctx) => {
    d.objectives.forEach((o, i) => {
      if (!o.id.startsWith(`${d.id}.`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['objectives', i, 'id'],
          message: `objective ${o.id} is not in domain ${d.id}`,
        })
      }
      for (const j of repeats(o.topics, normaliseText)) {
        ctx.addIssue({
          code: 'custom',
          path: ['objectives', i, 'topics', j],
          message: `duplicate topic "${o.topics[j]}"`,
        })
      }
    })
  })

export const ObjectivesFileSchema = z
  .strictObject({
    exam: text,
    /** Version of the official objectives document this file was transcribed from. */
    version: text,
    domains: z.array(DomainSchema).min(1),
  })
  .superRefine((f, ctx) => {
    const total = f.domains.reduce((sum, d) => sum + d.weight, 0)
    if (total !== 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['domains'],
        message: `domain weights sum to ${total}, expected 100`,
      })
    }
    for (const i of repeats(f.domains, (d) => d.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['domains', i, 'id'],
        message: `duplicate domain ${f.domains[i].id}`,
      })
    }
    const all = f.domains.flatMap((d, di) => d.objectives.map((o, oi) => ({ o, di, oi })))
    for (const i of repeats(all, (x) => x.o.id)) {
      const { o, di, oi } = all[i]
      ctx.addIssue({
        code: 'custom',
        path: ['domains', di, 'objectives', oi, 'id'],
        message: `duplicate objective ${o.id}`,
      })
    }
  })

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export const QuestionSchema = z
  .strictObject({
    id: z.string().regex(QUESTION_ID, 'must look like "q-2.4-007"'),
    objective: objectiveId,
    stem: text,
    /** 2 to 6 options, usually 4. */
    options: z.array(text).min(2).max(6),
    /** Indexes into `options`. More than one means multi-select. */
    answers: z.array(z.number().int().nonnegative()).min(1),
    /** One explanation per option, in the same order. */
    explanations: z.array(text),
    difficulty: z.literal([1, 2, 3]),
    topics,
  })
  .superRefine((q, ctx) => {
    const m = QUESTION_ID.exec(q.id)
    if (m && m[1] !== q.objective) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `ID objective ${m[1]} does not match objective ${q.objective}`,
      })
    }
    for (const i of repeats(q.options, normaliseText)) {
      ctx.addIssue({
        code: 'custom',
        path: ['options', i],
        message: `duplicate option text "${q.options[i]}"`,
      })
    }
    q.answers.forEach((a, i) => {
      if (a >= q.options.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['answers', i],
          message: `answer index ${a} is out of range (${q.options.length} options)`,
        })
      }
    })
    for (const i of repeats(q.answers)) {
      ctx.addIssue({
        code: 'custom',
        path: ['answers', i],
        message: `duplicate answer index ${q.answers[i]}`,
      })
    }
    if (q.answers.length >= q.options.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['answers'],
        message: 'at least one option must be wrong',
      })
    }
    if (q.explanations.length !== q.options.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['explanations'],
        message: `has ${q.explanations.length} explanations for ${q.options.length} options`,
      })
    }
  })

/** A question file: `questions/**\/*.json`, an array of questions. */
export const QuestionsFileSchema = z.array(QuestionSchema)

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

export const CardSchema = z.strictObject({
  id: z.string().regex(CARD_ID, 'must look like "c-ports-012"'),
  objective: objectiveId,
  front: text,
  back: text,
  topics,
})

/** A deck file: `cards/<deck>.json`. */
export const DeckFileSchema = z
  .strictObject({
    /** Must equal the file name without `.json`. */
    deck: slug,
    title: text,
    cards: z.array(CardSchema),
  })
  .superRefine((d, ctx) => {
    d.cards.forEach((c, i) => {
      const m = CARD_ID.exec(c.id)
      if (m && m[1] !== d.deck) {
        ctx.addIssue({
          code: 'custom',
          path: ['cards', i, 'id'],
          message: `ID deck "${m[1]}" does not match deck "${d.deck}"`,
        })
      }
    })
  })

// ---------------------------------------------------------------------------
// PBQs
// ---------------------------------------------------------------------------

/** A labelled thing with a slug ID, used inside PBQ payloads. */
const LabelledSchema = z.strictObject({ id: slug, label: text })

function checkLabelled(
  list: readonly { id: string; label: string }[],
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  for (const i of repeats(list, (x) => x.id)) {
    ctx.addIssue({
      code: 'custom',
      path: [...path, i, 'id'],
      message: `duplicate ID "${list[i].id}"`,
    })
  }
  for (const i of repeats(list, (x) => normaliseText(x.label))) {
    ctx.addIssue({
      code: 'custom',
      path: [...path, i, 'label'],
      message: `duplicate label "${list[i].label}"`,
    })
  }
}

/** Fields every PBQ has, whatever its type. */
const pbqBase = {
  id: z.string().regex(PBQ_ID, 'must look like "pbq-match-001"'),
  objective: objectiveId,
  prompt: text,
  /** Shown after the attempt. */
  explanation: text,
  topics,
}

function checkPbqId(p: { id: string; type: string }, ctx: z.RefinementCtx): void {
  const m = PBQ_ID.exec(p.id)
  if (m && m[1] !== p.type) {
    ctx.addIssue({
      code: 'custom',
      path: ['id'],
      message: `ID type "${m[1]}" does not match type "${p.type}"`,
    })
  }
}

// --- match / drag-drop (#15) ----------------------------------------------

export const MatchPayloadSchema = z.strictObject({
  /** Things to drag. Items with a `null` placement in the solution are distractors. */
  items: z.array(LabelledSchema).min(2),
  /** Buckets or slots to drop into. */
  targets: z.array(LabelledSchema).min(1),
  /** When false, each target takes at most one item. */
  allowMultiplePerTarget: z.boolean(),
})

export const MatchSolutionSchema = z.strictObject({
  /** Every item ID mapped to its target ID, or `null` for a distractor. */
  placements: z.record(slug, slug.nullable()),
})

export const MatchPbqSchema = z
  .strictObject({
    ...pbqBase,
    type: z.literal('match'),
    payload: MatchPayloadSchema,
    solution: MatchSolutionSchema,
  })
  .superRefine((p, ctx) => {
    checkPbqId(p, ctx)
    const { items, targets, allowMultiplePerTarget } = p.payload
    checkLabelled(items, ['payload', 'items'], ctx)
    checkLabelled(targets, ['payload', 'targets'], ctx)
    const itemIds = new Set(items.map((i) => i.id))
    const targetIds = new Set(targets.map((t) => t.id))
    const placements = p.solution.placements
    for (const id of itemIds) {
      if (!Object.hasOwn(placements, id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['solution', 'placements'],
          message: `item "${id}" has no placement (use null for a distractor)`,
        })
      }
    }
    const used = new Map<string, string>()
    for (const [item, target] of Object.entries(placements)) {
      const path = ['solution', 'placements', item]
      if (!itemIds.has(item)) {
        ctx.addIssue({ code: 'custom', path, message: `unknown item "${item}"` })
      }
      if (target === null) continue
      if (!targetIds.has(target)) {
        ctx.addIssue({ code: 'custom', path, message: `unknown target "${target}"` })
      } else if (!allowMultiplePerTarget && used.has(target)) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `target "${target}" already holds "${used.get(target)}" and allowMultiplePerTarget is false`,
        })
      }
      used.set(target, item)
    }
    if (used.size === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['solution', 'placements'],
        message: 'at least one item must be placed',
      })
    }
  })

// --- ordering (#16) --------------------------------------------------------

export const OrderingPayloadSchema = z.strictObject({
  /** Items in any order; the app shuffles them. */
  items: z.array(LabelledSchema).min(2),
  /**
   * Subset variant: how many items to pick and order. Required when the
   * solution orders fewer items than there are, and must equal its length.
   */
  pick: z.number().int().min(2).optional(),
})

export const OrderingSolutionSchema = z.strictObject({
  /** Item IDs in the correct order. */
  order: z.array(slug).min(2),
})

export const OrderingPbqSchema = z
  .strictObject({
    ...pbqBase,
    type: z.literal('ordering'),
    payload: OrderingPayloadSchema,
    solution: OrderingSolutionSchema,
  })
  .superRefine((p, ctx) => {
    checkPbqId(p, ctx)
    const { items, pick } = p.payload
    const { order } = p.solution
    checkLabelled(items, ['payload', 'items'], ctx)
    const ids = new Set(items.map((i) => i.id))
    order.forEach((id, i) => {
      if (!ids.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['solution', 'order', i],
          message: `unknown item "${id}"`,
        })
      }
    })
    for (const i of repeats(order)) {
      ctx.addIssue({
        code: 'custom',
        path: ['solution', 'order', i],
        message: `item "${order[i]}" appears twice`,
      })
    }
    if (pick !== undefined && pick !== order.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'pick'],
        message: `pick is ${pick} but the solution orders ${order.length} items`,
      })
    }
    if (pick === undefined && order.length < items.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'pick'],
        message: `solution orders ${order.length} of ${items.length} items; set pick for the subset variant`,
      })
    }
  })

// --- log / output analysis (#17) ------------------------------------------

export const ExhibitSchema = z.strictObject({
  id: slug,
  /** Tab title, e.g. "auth.log" or "nmap output". */
  title: text,
  /** One string per line, shown monospace and numbered from 1. */
  lines: z.array(z.string()).min(1),
})

const analysisQuestionBase = {
  id: slug,
  prompt: text,
  /** Optional per-question explanation, shown after the attempt. */
  explanation: text.optional(),
}
const choiceOptions = z.array(text).min(2).max(8)

export const AnalysisQuestionSchema = z.discriminatedUnion('kind', [
  /** Pick one option. */
  z.strictObject({ ...analysisQuestionBase, kind: z.literal('single'), options: choiceOptions }),
  /** Pick every correct option. */
  z.strictObject({ ...analysisQuestionBase, kind: z.literal('multi'), options: choiceOptions }),
  /** Pick one value from a short dropdown. */
  z.strictObject({ ...analysisQuestionBase, kind: z.literal('dropdown'), options: choiceOptions }),
  /** Select the offending line(s) in one exhibit; correct only on an exact match. */
  z.strictObject({ ...analysisQuestionBase, kind: z.literal('lines'), exhibit: slug }),
])

export const LogAnalysisPayloadSchema = z.strictObject({
  /** Shown as tabs when there is more than one. */
  exhibits: z.array(ExhibitSchema).min(1),
  questions: z.array(AnalysisQuestionSchema).min(1),
})

export const LogAnalysisSolutionSchema = z.strictObject({
  /**
   * Keyed by question ID. `single` and `dropdown`: one option index.
   * `multi`: option indexes. `lines`: 1-based line numbers.
   */
  answers: z.record(
    slug,
    z.union([z.number().int().nonnegative(), z.array(z.number().int().nonnegative()).min(1)]),
  ),
})

export const LogAnalysisPbqSchema = z
  .strictObject({
    ...pbqBase,
    type: z.literal('log-analysis'),
    payload: LogAnalysisPayloadSchema,
    solution: LogAnalysisSolutionSchema,
  })
  .superRefine((p, ctx) => {
    checkPbqId(p, ctx)
    const { exhibits, questions } = p.payload
    const answers = p.solution.answers
    for (const i of repeats(exhibits, (e) => e.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'exhibits', i, 'id'],
        message: `duplicate ID "${exhibits[i].id}"`,
      })
    }
    for (const i of repeats(questions, (q) => q.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'questions', i, 'id'],
        message: `duplicate ID "${questions[i].id}"`,
      })
    }
    const questionIds = new Set(questions.map((q) => q.id))
    for (const key of Object.keys(answers)) {
      if (!questionIds.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['solution', 'answers', key],
          message: `unknown question "${key}"`,
        })
      }
    }
    questions.forEach((q, qi) => {
      const path = ['solution', 'answers', q.id]
      const add = (message: string) => ctx.addIssue({ code: 'custom', path, message })
      const answer = own(answers, q.id)
      if (answer === undefined) {
        add(`question "${q.id}" has no answer`)
        return
      }
      if (q.kind !== 'lines') {
        for (const i of repeats(q.options, normaliseText)) {
          ctx.addIssue({
            code: 'custom',
            path: ['payload', 'questions', qi, 'options', i],
            message: `duplicate option text "${q.options[i]}"`,
          })
        }
      }
      if (q.kind === 'single' || q.kind === 'dropdown') {
        if (typeof answer !== 'number') return add(`a ${q.kind} answer is one option index`)
        if (answer >= q.options.length) {
          add(`answer index ${answer} is out of range (${q.options.length} options)`)
        }
        return
      }
      if (!Array.isArray(answer)) return add(`a ${q.kind} answer is an array`)
      for (const i of repeats(answer)) add(`duplicate value ${answer[i]}`)
      if (q.kind === 'multi') {
        for (const a of answer) {
          if (a >= q.options.length) {
            add(`answer index ${a} is out of range (${q.options.length} options)`)
          }
        }
        if (answer.length >= q.options.length) add('at least one option must be wrong')
        return
      }
      const exhibit = exhibits.find((e) => e.id === q.exhibit)
      if (!exhibit) {
        ctx.addIssue({
          code: 'custom',
          path: ['payload', 'questions', qi, 'exhibit'],
          message: `unknown exhibit "${q.exhibit}"`,
        })
        return
      }
      for (const line of answer) {
        if (line < 1 || line > exhibit.lines.length) {
          add(
            `line ${line} is out of range (exhibit "${exhibit.id}" has ${exhibit.lines.length} lines)`,
          )
        }
      }
    })
  })

// --- config fill-in (#18) --------------------------------------------------

export const ConfigColumnSchema = z.strictObject({
  id: slug,
  label: text,
  /** Dropdown choices for blanks in this column. Required if the column has a blank. */
  options: z.array(text).min(2).optional(),
})

/** A fixed cell is a string; a blank is `{ "blank": "<blank-id>" }`. */
export const ConfigCellSchema = z.union([z.string(), z.strictObject({ blank: slug })])

export const ConfigRowSchema = z.strictObject({
  id: slug,
  /** One cell per column, in column order. */
  cells: z.array(ConfigCellSchema).min(1),
})

export const ConfigFillPayloadSchema = z.strictObject({
  /** Optional scenario text shown above the table. */
  scenario: text.optional(),
  /** Optional static diagram, path relative to the site root. */
  image: z.strictObject({ src: text, alt: text }).optional(),
  columns: z.array(ConfigColumnSchema).min(1),
  rows: z.array(ConfigRowSchema).min(1),
})

export const ConfigFillSolutionSchema = z.strictObject({
  /** Accepted values for each blank ID; any one of them scores. */
  blanks: z.record(slug, z.array(text).min(1)),
})

export const ConfigFillPbqSchema = z
  .strictObject({
    ...pbqBase,
    type: z.literal('config-fill'),
    payload: ConfigFillPayloadSchema,
    solution: ConfigFillSolutionSchema,
  })
  .superRefine((p, ctx) => {
    checkPbqId(p, ctx)
    const { columns, rows } = p.payload
    const { blanks } = p.solution
    for (const i of repeats(columns, (c) => c.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'columns', i, 'id'],
        message: `duplicate ID "${columns[i].id}"`,
      })
    }
    for (const i of repeats(rows, (r) => r.id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'rows', i, 'id'],
        message: `duplicate ID "${rows[i].id}"`,
      })
    }
    columns.forEach((c, ci) => {
      for (const i of repeats(c.options ?? [], normaliseText)) {
        ctx.addIssue({
          code: 'custom',
          path: ['payload', 'columns', ci, 'options', i],
          message: `duplicate option "${c.options?.[i]}"`,
        })
      }
    })
    const blankColumn = new Map<string, number>()
    rows.forEach((r, ri) => {
      if (r.cells.length !== columns.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['payload', 'rows', ri, 'cells'],
          message: `has ${r.cells.length} cells for ${columns.length} columns`,
        })
      }
      r.cells.forEach((cell, ci) => {
        if (typeof cell === 'string' || ci >= columns.length) return
        const path = ['payload', 'rows', ri, 'cells', ci, 'blank']
        if (blankColumn.has(cell.blank)) {
          ctx.addIssue({ code: 'custom', path, message: `duplicate blank ID "${cell.blank}"` })
          return
        }
        blankColumn.set(cell.blank, ci)
        if (!columns[ci].options) {
          ctx.addIssue({
            code: 'custom',
            path: ['payload', 'columns', ci, 'options'],
            message: `column "${columns[ci].id}" has a blank but no options`,
          })
        }
      })
    })
    if (blankColumn.size === 0) {
      ctx.addIssue({ code: 'custom', path: ['payload', 'rows'], message: 'has no blanks' })
    }
    for (const [blank, ci] of blankColumn) {
      if (!Object.hasOwn(blanks, blank)) {
        ctx.addIssue({
          code: 'custom',
          path: ['solution', 'blanks'],
          message: `blank "${blank}" has no accepted values`,
        })
      }
      const options = columns[ci].options
      if (!options) continue
      const allowed = new Set(options)
      own(blanks, blank)?.forEach((v, i) => {
        if (!allowed.has(v)) {
          ctx.addIssue({
            code: 'custom',
            path: ['solution', 'blanks', blank, i],
            message: `"${v}" is not an option in column "${columns[ci].id}"`,
          })
        }
      })
    }
    for (const key of Object.keys(blanks)) {
      if (!blankColumn.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['solution', 'blanks', key],
          message: `unknown blank "${key}"`,
        })
      }
    }
  })

// --- all PBQs --------------------------------------------------------------

/** A PBQ file: `pbqs/<id>.json`. Narrow on `type` to get the payload shape. */
export const PbqSchema = z.discriminatedUnion('type', [
  MatchPbqSchema,
  OrderingPbqSchema,
  LogAnalysisPbqSchema,
  ConfigFillPbqSchema,
])

// ---------------------------------------------------------------------------
// Reads (#116): short case studies, one per file
// ---------------------------------------------------------------------------

/** A read's body must be this many words (about 3 to 5 minutes, with slack). */
export const READ_MIN_WORDS = 500
export const READ_MAX_WORDS = 1300

/** Text with balanced `**bold**` markers (the only inline formatting). */
const richText = text.refine(
  (s) => (s.match(/\*\*/g)?.length ?? 0) % 2 === 0,
  'has an unclosed ** (bold) marker',
)

export const ReadBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('heading'), text }),
  z.strictObject({ type: z.literal('paragraph'), text: richText }),
  z.strictObject({
    type: z.literal('list'),
    items: z.array(richText).min(1),
    /** Numbered instead of bulleted. */
    ordered: z.boolean().optional(),
  }),
  /** A boxed aside, such as "Exam tip" or "Key term". */
  z.strictObject({ type: z.literal('callout'), label: text, text: richText }),
])

/** One end-of-read check question: single answer, kept easy. */
export const ReadCheckSchema = z
  .strictObject({
    prompt: text,
    options: z.array(text).min(3).max(4),
    /** Index into `options`. */
    answer: z.number().int().nonnegative(),
    explanation: text,
  })
  .superRefine((c, ctx) => {
    if (c.answer >= c.options.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['answer'],
        message: `answer index ${c.answer} is out of range (${c.options.length} options)`,
      })
    }
    for (const i of repeats(c.options, normaliseText)) {
      ctx.addIssue({
        code: 'custom',
        path: ['options', i],
        message: `duplicate option text "${c.options[i]}"`,
      })
    }
  })

const httpsUrl = z.string().regex(/^https:\/\/[^\s]+$/, 'must be an https:// URL')

/**
 * Shown after the check questions. Real incidents are told without names in
 * the body and revealed here, with sources for every fact.
 */
export const ReadRevealSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fictional'), text: richText.optional() }),
  z.strictObject({
    kind: z.literal('real'),
    /** Name and year, such as "Equifax breach (2017)". */
    incident: text,
    /** What really happened and how the story maps onto it. */
    text: richText,
    sources: z.array(z.strictObject({ label: text, url: httpsUrl })).min(1),
  }),
])

export const ReadSchema = z
  .strictObject({
    id: z.string().regex(READ_ID, 'must look like "read-004"'),
    title: text,
    /** One or two sentences for the index and the Home card. */
    summary: text,
    /** Objectives the read covers; the first is its main one (used for the quiz link). */
    objectives: z.array(objectiveId).min(1),
    topics,
    /** Set on each part of a multi-part story. */
    series: z.strictObject({ id: slug, title: text, part: z.number().int().min(1) }).optional(),
    body: z.array(ReadBlockSchema).min(1),
    check: z.array(ReadCheckSchema).min(2).max(3),
    reveal: ReadRevealSchema,
  })
  .superRefine((r, ctx) => {
    for (const i of repeats(r.objectives)) {
      ctx.addIssue({
        code: 'custom',
        path: ['objectives', i],
        message: `duplicate objective ${r.objectives[i]}`,
      })
    }
    if (r.body[0]?.type === 'heading') {
      ctx.addIssue({
        code: 'custom',
        path: ['body', 0],
        message: 'must not start with a heading (the title is shown above it)',
      })
    }
    const words = readWordCount(r.body)
    if (words < READ_MIN_WORDS || words > READ_MAX_WORDS) {
      ctx.addIssue({
        code: 'custom',
        path: ['body'],
        message: `has ${words} words; a read needs ${READ_MIN_WORDS} to ${READ_MAX_WORDS} (aim for 600 to 1000)`,
      })
    }
  })

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type Objective = z.infer<typeof ObjectiveSchema>
export type Domain = z.infer<typeof DomainSchema>
export type ObjectivesFile = z.infer<typeof ObjectivesFileSchema>
export type Question = z.infer<typeof QuestionSchema>
export type Card = z.infer<typeof CardSchema>
export type DeckFile = z.infer<typeof DeckFileSchema>
export type Pbq = z.infer<typeof PbqSchema>
export type PbqType = Pbq['type']
export type MatchPbq = z.infer<typeof MatchPbqSchema>
export type OrderingPbq = z.infer<typeof OrderingPbqSchema>
export type LogAnalysisPbq = z.infer<typeof LogAnalysisPbqSchema>
export type ConfigFillPbq = z.infer<typeof ConfigFillPbqSchema>
export type AnalysisQuestion = z.infer<typeof AnalysisQuestionSchema>
export type Exhibit = z.infer<typeof ExhibitSchema>
export type ConfigCell = z.infer<typeof ConfigCellSchema>
export type Read = z.infer<typeof ReadSchema>
export type ReadBlock = z.infer<typeof ReadBlockSchema>
export type ReadCheck = z.infer<typeof ReadCheckSchema>
export type ReadReveal = z.infer<typeof ReadRevealSchema>
