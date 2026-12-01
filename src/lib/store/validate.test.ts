import { SCHEMA_VERSION } from './schema'
import {
  EXPORT_FORMAT,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  SYNCED_STORES,
  type SyncedStoreName,
} from './types'
import {
  MAX_EXPORT_BYTES,
  MAX_FUTURE_SKEW_MS,
  ProgressImportError,
  parseProgressExport,
} from './validate'

const NOW = 1_800_000_000_000
const base = { updatedAt: NOW - 1, deviceId: 'd' }

function blob(store: SyncedStoreName, records: unknown[]) {
  return {
    format: EXPORT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: NOW,
    deviceId: 'd',
    records: { [store]: records },
  }
}

const parse = (store: SyncedStoreName, record: unknown) =>
  parseProgressExport(blob(store, [record]), { now: NOW })

const valid: Record<SyncedStoreName, object> = {
  questionProgress: { id: 'q', ...base, attempts: [{ at: 1, correct: true }] },
  cardProgress: { id: 'c', ...base, fsrs: { due: 5 } },
  pbqProgress: { id: 'p', ...base, attempts: [{ at: 1, earned: 2, possible: 4 }] },
  settings: {
    id: 'settings',
    ...base,
    examDate: '2027-03-01',
    dailyGoals: { cards: 50 },
    newCardLimit: 20,
  },
  activity: { id: '2026-01-05', ...base, byDevice: { d: { questions: 1, cards: 0, pbqs: 0 } } },
}

const invalid: [SyncedStoreName, string, object][] = [
  ['questionProgress', 'attempts missing', { id: 'q', ...base }],
  [
    'questionProgress',
    'correct not boolean',
    { id: 'q', ...base, attempts: [{ at: 1, correct: 1 }] },
  ],
  ['questionProgress', 'attempt without at', { id: 'q', ...base, attempts: [{ correct: true }] }],
  ['cardProgress', 'fsrs missing', { id: 'c', ...base }],
  [
    'pbqProgress',
    'earned not a number',
    { id: 'p', ...base, attempts: [{ at: 1, earned: '2', possible: 4 }] },
  ],
  [
    'pbqProgress',
    'earned over possible',
    { id: 'p', ...base, attempts: [{ at: 1, earned: 5, possible: 4 }] },
  ],
  [
    'pbqProgress',
    'possible zero',
    { id: 'p', ...base, attempts: [{ at: 1, earned: 0, possible: 0 }] },
  ],
  [
    'pbqProgress',
    'negative earned',
    { id: 'p', ...base, attempts: [{ at: 1, earned: -1, possible: 4 }] },
  ],
  ['settings', 'examDate not a string', { id: 'settings', ...base, examDate: 20270301 }],
  ['settings', 'dailyGoals not an object', { id: 'settings', ...base, dailyGoals: 5 }],
  [
    'settings',
    'dailyGoals value not a number',
    { id: 'settings', ...base, dailyGoals: { cards: 'x' } },
  ],
  ['settings', 'newCardLimit not a number', { id: 'settings', ...base, newCardLimit: '20' }],
  ['activity', 'byDevice missing', { id: 'a', ...base, questions: 1 }],
  ['activity', 'count missing', { id: 'a', ...base, byDevice: { d: { questions: 1, cards: 0 } } }],
  [
    'activity',
    'count not finite',
    { id: 'a', ...base, byDevice: { d: { questions: NaN, cards: 0, pbqs: 0 } } },
  ],
]

describe('parseProgressExport record checks', () => {
  it.each(SYNCED_STORES)('accepts a valid %s record', (store) => {
    expect(parse(store, valid[store]).records[store]).toHaveLength(1)
  })

  it.each(invalid)('rejects %s with %s', (store, _why, record) => {
    expect(() => parse(store, record)).toThrow(ProgressImportError)
  })

  it.each([
    ['missing id', { ...valid.cardProgress, id: undefined }],
    ['empty id', { ...valid.cardProgress, id: '' }],
    ['missing deviceId', { ...valid.cardProgress, deviceId: undefined }],
    ['fractional updatedAt', { ...valid.cardProgress, updatedAt: 1.5 }],
    ['unsafe updatedAt', { ...valid.cardProgress, updatedAt: Number.MAX_SAFE_INTEGER + 2 }],
    [
      'updatedAt over a day ahead',
      { ...valid.cardProgress, updatedAt: NOW + MAX_FUTURE_SKEW_MS + 1 },
    ],
  ])('rejects a record with %s', (_why, record) => {
    expect(() => parse('cardProgress', record)).toThrow(ProgressImportError)
  })

  it('allows modest clock skew', () => {
    const record = { ...valid.cardProgress, updatedAt: NOW + MAX_FUTURE_SKEW_MS }
    expect(parse('cardProgress', record).records.cardProgress).toHaveLength(1)
  })
})

describe('parseProgressExport normalisation and limits', () => {
  it('sorts and truncates question attempts to the most recent cap', () => {
    const attempts = Array.from({ length: QUESTION_ATTEMPT_CAP + 10 }, (_, i) => ({
      at: QUESTION_ATTEMPT_CAP + 10 - i, // newest first
      correct: true,
    }))
    const [r] = parse('questionProgress', { id: 'q', ...base, attempts }).records.questionProgress
    expect(r.attempts).toHaveLength(QUESTION_ATTEMPT_CAP)
    expect(r.attempts[0].at).toBe(11)
    expect(r.attempts.at(-1)!.at).toBe(QUESTION_ATTEMPT_CAP + 10)
  })

  it('truncates PBQ attempts to the most recent cap', () => {
    const attempts = Array.from({ length: PBQ_ATTEMPT_CAP + 3 }, (_, i) => ({
      at: i,
      earned: 1,
      possible: 1,
    }))
    const [r] = parse('pbqProgress', { id: 'p', ...base, attempts }).records.pbqProgress
    expect(r.attempts).toHaveLength(PBQ_ATTEMPT_CAP)
    expect(r.attempts[0].at).toBe(3)
  })

  it('rejects a blob over 5 MB', () => {
    const big = { ...valid.cardProgress, fsrs: 'x'.repeat(MAX_EXPORT_BYTES) }
    expect(() => parse('cardProgress', big)).toThrow(/5 MB/)
  })
})
