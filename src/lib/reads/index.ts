/**
 * Pure logic for case-study reads (#116): today's pick, search, series
 * navigation and reading time. No React or DOM.
 */
import { readMinutes, readWordCount } from '../content/words'
import type { Read } from '../content/schema'
import { localDateKey } from '../localDate'

/** What the app knows about one read on this account. */
export interface ReadState {
  /** Epoch ms the read was last finished, or null. */
  readAt: number | null
  favourite: boolean
}

export type ReadStates = ReadonlyMap<string, ReadState>

const isRead = (states: ReadStates, id: string) => states.get(id)?.readAt != null

/** Estimated whole minutes to read the body. */
export function minutesFor(read: Pick<Read, 'body'>): number {
  return readMinutes(readWordCount(read.body))
}

/** The parts of a read's series in part order, or just the read itself. */
export function seriesParts(reads: readonly Read[], read: Read): Read[] {
  const s = read.series
  if (!s) return [read]
  return reads.filter((r) => r.series?.id === s.id).sort((a, b) => a.series!.part - b.series!.part)
}

export interface SeriesPosition {
  part: number
  total: number
  prev?: Read
  next?: Read
}

/** Where a read sits in its series; undefined for a standalone read. */
export function seriesPosition(reads: readonly Read[], read: Read): SeriesPosition | undefined {
  if (!read.series) return undefined
  const parts = seriesParts(reads, read)
  const i = parts.findIndex((r) => r.id === read.id)
  return { part: read.series.part, total: parts.length, prev: parts[i - 1], next: parts[i + 1] }
}

/**
 * The read to suggest next, ignoring what was read today:
 *
 * 1. the next unread part of a series already started (the series whose
 *    first unread part comes earliest in reading order);
 * 2. otherwise the first unread read in reading order (ID order);
 * 3. once everything is read, the one read longest ago, for a re-read.
 */
export function nextRead(reads: readonly Read[], states: ReadStates): Read | undefined {
  const started = new Set(
    reads.filter((r) => r.series && isRead(states, r.id)).map((r) => r.series!.id),
  )
  const unread = reads.filter((r) => !isRead(states, r.id))
  const continuing = unread.find((r) => r.series && started.has(r.series.id))
  if (continuing) return continuing
  if (unread[0]) return unread[0]
  let oldest: Read | undefined
  let oldestAt = Infinity
  for (const r of reads) {
    const at = states.get(r.id)?.readAt ?? Infinity
    if (at < oldestAt) {
      oldest = r
      oldestAt = at
    }
  }
  return oldest ?? reads[0]
}

export interface DailyRead {
  /** Today's read. */
  read: Read
  /** True once a read was finished today (local date); `read` is then that read. */
  done: boolean
  /** What to read after it, when `done`. */
  next?: Read
}

/**
 * Today's read. Once any read is finished on the local date of `now`, that one
 * stays today's read (marked done), so the card doesn't jump on to the next
 * read the moment you finish; otherwise it is `nextRead`.
 */
export function dailyRead(
  reads: readonly Read[],
  states: ReadStates,
  now: number,
): DailyRead | undefined {
  const today = localDateKey(now)
  let doneToday: Read | undefined
  let doneAt = -Infinity
  for (const r of reads) {
    const at = states.get(r.id)?.readAt
    // The latest finished today: after a series part, "next" is the part after it.
    if (at != null && localDateKey(at) === today && at > doneAt) {
      doneToday = r
      doneAt = at
    }
  }
  if (doneToday) {
    const next = nextRead(reads, states)
    return { read: doneToday, done: true, next: next?.id === doneToday.id ? undefined : next }
  }
  const read = nextRead(reads, states)
  return read && { read, done: false }
}

/** Lowercase words of 2+ letters or digits (keeps "802.1x" and "3-2-1" whole). */
function tokens(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9][a-z0-9.\-']*[a-z0-9]|[a-z0-9]/g) ?? []
}

function bodyText(read: Read): string {
  return read.body
    .map((b) =>
      b.type === 'list'
        ? b.items.join(' ')
        : b.type === 'callout'
          ? `${b.label} ${b.text}`
          : b.text,
    )
    .join(' ')
    .replace(/\*\*/g, '')
}

export interface SearchIndexEntry {
  read: Read
  /** Weighted fields, as lowercase words. */
  fields: { tokens: string[]; weight: number }[]
}

/**
 * Prepares reads for `searchReads`. The reveal is left out on purpose, so
 * searching a real incident's name doesn't give away which story it is.
 */
export function buildSearchIndex(reads: readonly Read[]): SearchIndexEntry[] {
  return reads.map((read) => ({
    read,
    fields: [
      { text: read.title, weight: 5 },
      { text: [read.summary, read.series?.title ?? ''].join(' '), weight: 3 },
      { text: [...(read.topics ?? []), ...read.objectives].join(' '), weight: 3 },
      { text: [bodyText(read), ...read.check.map((c) => c.prompt)].join(' '), weight: 1 },
    ].map((f) => ({ tokens: tokens(f.text), weight: f.weight })),
  }))
}

/**
 * Reads matching every word of `query` (each word as a prefix of a word in the
 * read), best match first; ties keep reading order. An empty query matches all.
 */
export function searchReads(index: readonly SearchIndexEntry[], query: string): Read[] {
  const words = tokens(query)
  if (words.length === 0) return index.map((e) => e.read)
  const scored: { read: Read; score: number; order: number }[] = []
  index.forEach((entry, order) => {
    let score = 0
    for (const w of words) {
      let best = 0
      for (const f of entry.fields) {
        const hits = f.tokens.filter((t) => t.startsWith(w)).length
        if (hits > 0) best = Math.max(best, f.weight * (1 + Math.min(hits, 5) / 10))
      }
      if (best === 0) return
      score += best
    }
    scored.push({ read: entry.read, score, order })
  })
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.read)
}
