import { describe, expect, it } from 'vitest'
import type { Read } from '../content/schema'
import {
  buildSearchIndex,
  dailyRead,
  minutesFor,
  nextRead,
  searchReads,
  seriesPosition,
  type ReadState,
} from '.'

function read(id: string, extra: Partial<Read> = {}): Read {
  return {
    id,
    title: `Title ${id}`,
    summary: 'A summary.',
    objectives: ['1.1'],
    body: [{ type: 'paragraph', text: 'Body text.' }],
    check: [],
    reveal: { kind: 'fictional' },
    ...extra,
  }
}

const series = (id: string, part: number) => ({ id, title: `Series ${id}`, part })

/** Local noon on 2026-12-03, plus `days`. */
const day = (days: number, hour = 12) => new Date(2026, 11, 3 + days, hour).getTime()

const states = (entries: Record<string, Partial<ReadState>>) =>
  new Map(Object.entries(entries).map(([id, s]) => [id, { readAt: null, favourite: false, ...s }]))

const a = read('read-001')
const s1 = read('read-002', { series: series('ir', 1) })
const s2 = read('read-003', { series: series('ir', 2) })
const s3 = read('read-004', { series: series('ir', 3) })
const b = read('read-005')
const all = [a, s1, s2, s3, b]

describe('minutesFor', () => {
  it('rounds words at 200 a minute, at least 1', () => {
    expect(minutesFor(read('r', { body: [{ type: 'paragraph', text: 'x' }] }))).toBe(1)
    const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
    expect(minutesFor(read('r', { body: [{ type: 'paragraph', text: words(800) }] }))).toBe(4)
    expect(
      minutesFor(
        read('r', {
          body: [
            { type: 'paragraph', text: words(300) },
            { type: 'list', items: [words(200), words(200)] },
            { type: 'callout', label: 'Tip', text: `**${words(299)}**` },
          ],
        }),
      ),
    ).toBe(5)
  })
})

describe('seriesPosition', () => {
  it('gives part, total and neighbours, whatever the list order', () => {
    const shuffled = [s3, b, s1, a, s2]
    expect(seriesPosition(shuffled, s2)).toEqual({ part: 2, total: 3, prev: s1, next: s3 })
    expect(seriesPosition(shuffled, s1)).toMatchObject({ prev: undefined, next: s2 })
    expect(seriesPosition(shuffled, s3)).toMatchObject({ prev: s2, next: undefined })
  })

  it('is undefined for a standalone read', () => {
    expect(seriesPosition(all, a)).toBeUndefined()
  })
})

describe('nextRead', () => {
  it('starts at the first read in reading order', () => {
    expect(nextRead(all, new Map())).toBe(a)
  })

  it('skips reads already read', () => {
    expect(nextRead(all, states({ 'read-001': { readAt: day(-1) } }))).toBe(s1)
  })

  it('continues a started series before earlier unread reads', () => {
    // Part 1 was opened from the index ahead of the earlier standalone read.
    expect(nextRead(all, states({ 'read-002': { readAt: day(-1) } }))).toBe(s2)
    expect(
      nextRead(
        [b, s1, s2, s3],
        states({ 'read-002': { readAt: day(-2) }, 'read-003': { readAt: day(-1) } }),
      ),
    ).toBe(s3)
  })

  it('treats a read marked unread (readAt null) as unread', () => {
    expect(nextRead(all, states({ 'read-001': { readAt: null, favourite: true } }))).toBe(a)
  })

  it('suggests the read finished longest ago once everything is read', () => {
    const everything = states({
      'read-001': { readAt: day(-1) },
      'read-002': { readAt: day(-5) },
      'read-003': { readAt: day(-4) },
      'read-004': { readAt: day(-3) },
      'read-005': { readAt: day(-2) },
    })
    expect(nextRead(all, everything)).toBe(s1)
  })

  it('is undefined with no reads', () => {
    expect(nextRead([], new Map())).toBeUndefined()
  })
})

describe('dailyRead', () => {
  it('is the next read when nothing was read today', () => {
    expect(dailyRead(all, states({ 'read-001': { readAt: day(-1) } }), day(0))).toEqual({
      read: s1,
      done: false,
    })
  })

  it('stays on the read finished today and offers the next one', () => {
    const st = states({ 'read-001': { readAt: day(0, 9) } })
    expect(dailyRead(all, st, day(0, 20))).toEqual({ read: a, done: true, next: s1 })
  })

  it('after a series part today, next is the following part', () => {
    const st = states({ 'read-001': { readAt: day(0, 8) }, 'read-002': { readAt: day(0, 9) } })
    expect(dailyRead(all, st, day(0))).toEqual({ read: s1, done: true, next: s2 })
  })

  it('moves on the next local day', () => {
    const st = states({ 'read-001': { readAt: day(0, 23) } })
    expect(dailyRead(all, st, day(1, 0))).toEqual({ read: s1, done: false })
  })

  it('has no next when the only read is the one done today', () => {
    expect(dailyRead([a], states({ 'read-001': { readAt: day(0) } }), day(0))).toEqual({
      read: a,
      done: true,
      next: undefined,
    })
  })

  it('is undefined with no reads', () => {
    expect(dailyRead([], new Map(), day(0))).toBeUndefined()
  })
})

describe('searchReads', () => {
  const phishing = read('read-010', {
    title: 'The invoice that was not',
    summary: 'A finance clerk gets an urgent email.',
    topics: ['Phishing'],
    body: [{ type: 'paragraph', text: 'The **802.1X** port was open and the BEC went through.' }],
  })
  const ransomware = read('read-011', {
    title: 'Friday night ransomware',
    summary: 'The backups were on the same network.',
    objectives: ['4.8'],
    body: [{ type: 'paragraph', text: 'A phishing email started it all.' }],
    reveal: {
      kind: 'real',
      incident: 'Secret Pipeline (2021)',
      text: 'It was real.',
      sources: [{ label: 'x', url: 'https://example.com' }],
    },
  })
  const index = buildSearchIndex([phishing, ransomware])

  it('returns everything, in order, for an empty query', () => {
    expect(searchReads(index, '  ')).toEqual([phishing, ransomware])
  })

  it('ranks a title or topic match above a body match', () => {
    expect(searchReads(index, 'phish')).toEqual([phishing, ransomware])
    expect(searchReads(index, 'RANSOM')).toEqual([ransomware])
  })

  it('needs every word to match', () => {
    expect(searchReads(index, 'phishing backups')).toEqual([ransomware])
    expect(searchReads(index, 'phishing zebra')).toEqual([])
  })

  it('matches technical tokens and objective IDs, ignoring bold markers', () => {
    expect(searchReads(index, '802.1x')).toEqual([phishing])
    expect(searchReads(index, '4.8')).toEqual([ransomware])
  })

  it('never searches the reveal, so a real incident is not given away', () => {
    expect(searchReads(index, 'pipeline')).toEqual([])
  })
})
