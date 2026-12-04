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
  MAX_ID_LENGTH,
  MAX_JSON_DEPTH,
  MAX_NEW_CARD_LIMIT,
  ProgressImportError,
  isDateKey,
  isDeviceId,
  isJsonValue,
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
  flags: {
    id: 'q-1.1-001',
    ...base,
    reason: 'typo',
    note: 'Stem says "recieve"',
    createdAt: 5,
    resolved: false,
  },
  activity: { id: '2026-01-05', ...base, byDevice: { d: { questions: 1, cards: 0, pbqs: 0 } } },
  readProgress: { id: 'read-001', ...base, readAt: 7 },
  favourites: { id: 'read-001', ...base, favourite: true },
}

function valid_flag() {
  return { id: 'q-1', ...base, reason: 'unclear', note: '', createdAt: 1, resolved: false }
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
  ['flags', 'empty id', { ...valid_flag(), id: '' }],
  ['flags', 'id too long', { ...valid_flag(), id: 'x'.repeat(201) }],
  ['flags', 'id not a string', { ...valid_flag(), id: 7 }],
  ['flags', 'deleted not boolean', { ...valid_flag(), deleted: 'yes' }],
  ['flags', 'unknown reason', { ...valid_flag(), reason: 'rude' }],
  ['flags', 'note not a string', { ...valid_flag(), note: 5 }],
  ['flags', 'note too long', { ...valid_flag(), note: 'x'.repeat(1001) }],
  ['flags', 'createdAt missing', { ...valid_flag(), createdAt: undefined }],
  ['flags', 'resolved not boolean', { ...valid_flag(), resolved: 'no' }],
  ['activity', 'byDevice missing', { id: 'a', ...base, questions: 1 }],
  ['activity', 'count missing', { id: 'a', ...base, byDevice: { d: { questions: 1, cards: 0 } } }],
  [
    'activity',
    'count not finite',
    { id: 'a', ...base, byDevice: { d: { questions: NaN, cards: 0, pbqs: 0 } } },
  ],
  ['readProgress', 'readAt missing', { id: 'read-001', ...base }],
  ['readProgress', 'readAt a string', { id: 'read-001', ...base, readAt: '2026-01-01' }],
  ['readProgress', 'readAt negative', { id: 'read-001', ...base, readAt: -1 }],
  ['favourites', 'favourite missing', { id: 'read-001', ...base }],
  ['favourites', 'favourite not boolean', { id: 'read-001', ...base, favourite: 1 }],
]

describe('read progress', () => {
  it('accepts readAt null (marked unread) and drops unknown fields', () => {
    const r = parse('readProgress', { id: 'read-001', ...base, readAt: null, extra: 1 })
    expect(r.records.readProgress).toEqual([{ id: 'read-001', ...base, readAt: null }])
  })
})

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

  it('reads an export from before flags existed as having none', () => {
    const old = { ...blob('cardProgress', []), schemaVersion: 1 }
    const parsed = parseProgressExport(old, { now: NOW })
    expect(parsed.records.flags).toEqual([])
    expect(parsed.schemaVersion).toBe(SCHEMA_VERSION)
  })

  it('keeps a deleted tombstone', () => {
    const [f] = parse('flags', { ...valid.flags, deleted: true }).records.flags
    expect(f.deleted).toBe(true)
  })

  it('drops unknown fields from a flag', () => {
    const [f] = parse('flags', { ...valid.flags, extra: 1 }).records.flags
    expect(f).not.toHaveProperty('extra')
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

const counts = { questions: 1, cards: 0, pbqs: 0 }

describe('parseProgressExport IDs and fields', () => {
  it.each([
    ['settings', 'id other than SETTINGS_ID', { ...valid.settings, id: 'prefs' }],
    ['activity', 'id not a date', { ...valid.activity, id: 'yesterday' }],
    ['activity', 'id with an impossible month', { ...valid.activity, id: '2026-13-01' }],
    [
      'questionProgress',
      'id over the length limit',
      { ...valid.questionProgress, id: 'q'.repeat(MAX_ID_LENGTH + 1) },
    ],
    ['questionProgress', 'non-string id', { ...valid.questionProgress, id: 7 }],
    ['settings', 'negative newCardLimit', { ...valid.settings, newCardLimit: -1 }],
    ['settings', 'fractional newCardLimit', { ...valid.settings, newCardLimit: 1.5 }],
    [
      'settings',
      'newCardLimit over the max',
      { ...valid.settings, newCardLimit: MAX_NEW_CARD_LIMIT + 1 },
    ],
    ['settings', 'examDate not YYYY-MM-DD', { ...valid.settings, examDate: 'March' }],
    [
      'activity',
      'negative count',
      { ...valid.activity, byDevice: { d: { ...counts, questions: -1 } } },
    ],
    [
      'activity',
      'fractional count',
      { ...valid.activity, byDevice: { d: { ...counts, questions: 0.5 } } },
    ],
  ] as [SyncedStoreName, string, object][])('rejects %s with %s', (store, _why, record) => {
    expect(() => parse(store, record)).toThrow(ProgressImportError)
  })

  it.each([
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    '-x',
    'a b',
    'x'.repeat(65),
    '',
  ])('rejects device ID %j in byDevice and on the record', (device) => {
    // JSON.parse makes "__proto__" an own key, as a hostile blob would.
    const byDevice = JSON.parse(`{${JSON.stringify(device)}:${JSON.stringify(counts)}}`) as object
    expect(Object.keys(byDevice)).toEqual([device])
    expect(() => parse('activity', { ...valid.activity, byDevice })).toThrow(ProgressImportError)
    expect(() => parse('cardProgress', { ...valid.cardProgress, deviceId: device })).toThrow(
      ProgressImportError,
    )
  })

  it('accepts UUID and slug device IDs and builds byDevice without a prototype', () => {
    const uuid = '0b6f7c1e-2d3a-4f5b-9c8d-1e2f3a4b5c6d'
    expect(isDeviceId(uuid)).toBe(true)
    const [r] = parse('activity', {
      ...valid.activity,
      deviceId: uuid,
      byDevice: { [uuid]: counts, desk_1: counts },
    }).records.activity
    expect(Object.getPrototypeOf(r.byDevice)).toBeNull()
    expect(Object.keys(r.byDevice)).toEqual([uuid, 'desk_1'])
  })

  it('drops unknown fields', () => {
    const parsed = parseProgressExport(
      {
        ...blob('settings', []),
        records: {
          settings: [{ ...valid.settings, theme: 'dark', dailyGoals: { cards: 5, naps: 2 } }],
          questionProgress: [
            {
              ...valid.questionProgress,
              extra: 1,
              attempts: [{ at: 1, correct: true, note: 'x' }],
            },
          ],
          activity: [{ ...valid.activity, byDevice: { d: { ...counts, naps: 4 } } }],
        },
      },
      { now: NOW },
    )
    expect(parsed.records.settings[0]).not.toHaveProperty('theme')
    expect(parsed.records.settings[0].dailyGoals).toEqual({ cards: 5 })
    expect(parsed.records.questionProgress[0]).not.toHaveProperty('extra')
    expect(parsed.records.questionProgress[0].attempts[0]).toEqual({ at: 1, correct: true })
    expect(parsed.records.activity[0].byDevice.d).toEqual(counts)
  })

  it('rejects card state that is not plain JSON', () => {
    expect(() => parse('cardProgress', { ...valid.cardProgress, fsrs: { due: NaN } })).toThrow(
      ProgressImportError,
    )
  })
})

/** `levels` nested arrays around a number; `[[1]]` is 2 levels. */
const nested = (levels: number): unknown => {
  let v: unknown = 1
  for (let i = 0; i < levels; i++) v = [v]
  return v
}

describe('isJsonValue limits', () => {
  it(`accepts nesting up to ${MAX_JSON_DEPTH} levels and rejects deeper`, () => {
    expect(isJsonValue(nested(MAX_JSON_DEPTH))).toBe(true)
    expect(isJsonValue(nested(MAX_JSON_DEPTH + 1))).toBe(false)
  })

  it('rejects sparse arrays', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(isJsonValue([1, , 2])).toBe(false)
    expect(isJsonValue(new Array(3))).toBe(false)
  })

  it('reports over-deep card state on import as ProgressImportError', () => {
    for (const levels of [MAX_JSON_DEPTH + 1, 100_000]) {
      const record = { ...valid.cardProgress, fsrs: nested(levels) }
      expect(() => parse('cardProgress', record)).toThrow(ProgressImportError)
    }
  })
})

describe('isDateKey', () => {
  it('accepts real dates only', () => {
    expect(isDateKey('2024-02-29')).toBe(true)
    expect(isDateKey('2026-12-31')).toBe(true)
    for (const bad of [
      '2026-02-29',
      '2026-02-30',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-1-1',
      20260101,
    ]) {
      expect(isDateKey(bad)).toBe(false)
    }
  })

  it('rejects impossible dates in activity ids and examDate', () => {
    expect(() => parse('activity', { ...valid.activity, id: '2026-02-30' })).toThrow(
      ProgressImportError,
    )
    expect(() => parse('settings', { ...valid.settings, examDate: '2026-02-30' })).toThrow(
      ProgressImportError,
    )
  })
})

describe('isJsonValue', () => {
  it('accepts plain JSON and rejects everything else', () => {
    expect(isJsonValue({ a: [1, 'x', null, true, { b: 2 }] })).toBe(true)
    expect(isJsonValue(Object.create(null))).toBe(true)
    const shared = { n: 1 }
    expect(isJsonValue([shared, shared])).toBe(true) // repeated, not cyclic
    const bad: unknown[] = [
      undefined,
      NaN,
      Infinity,
      () => 1,
      new Date(),
      new Map(),
      1n,
      [undefined],
    ]
    for (const v of bad) expect(isJsonValue(v)).toBe(false)
  })
})
