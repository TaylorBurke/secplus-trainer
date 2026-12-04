import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { openDB } from 'idb'
import {
  activityTotals,
  getProgressStore,
  localDateKey,
  openProgressStore,
  type ProgressStore,
} from './progressStore'
import {
  FlagChangedError,
  ProgressStoreBlockedError,
  ProgressStoreClosedError,
  ProgressStoreOutdatedError,
} from './errors'
import { DEFAULT_DB_NAME, migrations, SCHEMA_VERSION, type Migration } from './schema'
import {
  EXPORT_FORMAT,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  type ActivityKind,
  type JsonValue,
  type ProgressExport,
  type SettingsFields,
  type StoreChange,
} from './types'
import { MAX_PASSPHRASE_LENGTH } from './progressStore'
import {
  MAX_ID_LENGTH,
  MAX_NEW_CARD_LIMIT,
  ProgressImportError,
  parseProgressExport,
} from './validate'

let open: ProgressStore[] = []

/** Opens a store with a controllable clock. */
async function makeStore(dbName = 'test', start = 1_000) {
  let t = start
  const clock = {
    now: () => t,
    set: (v: number) => {
      t = v
    },
  }
  const store = await openProgressStore({ dbName, now: clock.now })
  open.push(store)
  return { store, clock }
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
  for (const s of open) s.close()
  open = []
})

describe('persistence', () => {
  it('keeps records and the device ID across a reopen', async () => {
    const { store } = await makeStore('persist')
    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.updateSettings({ examDate: '2027-03-01' })
    const { deviceId } = store
    store.close()

    const { store: reopened } = await makeStore('persist')
    expect(reopened.deviceId).toBe(deviceId)
    expect((await reopened.get('questionProgress', 'q-1'))?.attempts).toHaveLength(1)
    expect((await reopened.getSettings())?.examDate).toBe('2027-03-01')
    expect(await reopened.getMeta()).toEqual({
      deviceId,
      lastSyncAt: null,
      schemaVersion: SCHEMA_VERSION,
    })
  })

  it('gives each database its own device ID', async () => {
    const { store: a } = await makeStore('a')
    const { store: b } = await makeStore('b')
    expect(a.deviceId).not.toBe(b.deviceId)
  })

  it('stores lastSyncAt in meta', async () => {
    const { store } = await makeStore()
    await store.setLastSyncAt(42)
    expect((await store.getMeta()).lastSyncAt).toBe(42)
  })
})

describe('sync passphrase', () => {
  it('is null until set, then saved trimmed and kept across a reopen', async () => {
    const { store } = await makeStore('pass')
    expect(await store.getSyncPassphrase()).toBeNull()
    await store.setSyncPassphrase('  correct-horse-battery  ')
    expect(await store.getSyncPassphrase()).toBe('correct-horse-battery')
    store.close()
    const { store: reopened } = await makeStore('pass')
    expect(await reopened.getSyncPassphrase()).toBe('correct-horse-battery')
  })

  it('stays out of getMeta, exports and other devices', async () => {
    const { store: a } = await makeStore('a')
    const { store: b } = await makeStore('b')
    await a.setSyncPassphrase('device-local-secret')
    await a.setLastSyncAt(7)
    await a.recordQuestionAttempt('q-1', { correct: true })
    expect(await a.getMeta()).toEqual({
      deviceId: a.deviceId,
      lastSyncAt: 7,
      schemaVersion: SCHEMA_VERSION,
    })
    const blob = await a.exportAll()
    expect(JSON.stringify(blob)).not.toContain('device-local-secret')
    await b.importAll(blob)
    await b.mergeRecords(blob)
    expect(await b.getSyncPassphrase()).toBeNull()
    // Importing over A keeps its passphrase too.
    await a.importAll(await b.exportAll())
    expect(await a.getSyncPassphrase()).toBe('device-local-secret')
  })

  it('survives setLastSyncAt and schema upgrades', async () => {
    const { store } = await makeStore('up-pass')
    await store.setSyncPassphrase('kept-through-upgrades')
    await store.setLastSyncAt(9)
    store.close()
    const upgraded = await openProgressStore({
      dbName: 'up-pass',
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    open.push(upgraded)
    expect(await upgraded.getSyncPassphrase()).toBe('kept-through-upgrades')
    expect((await upgraded.getMeta()).lastSyncAt).toBe(9)
  })

  it('removes it with null and emits meta changes', async () => {
    const { store } = await makeStore()
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    await store.setSyncPassphrase('to-be-removed')
    await store.setSyncPassphrase(null)
    expect(await store.getSyncPassphrase()).toBeNull()
    expect(changes).toEqual([{ store: 'meta' }, { store: 'meta' }])
  })

  it('rejects empty, non-ASCII and over-long passphrases', async () => {
    const { store } = await makeStore()
    for (const bad of ['', '   ', 'pässword-with-umlaut', 'tab\tinside', 'x'.repeat(513)]) {
      await expect(store.setSyncPassphrase(bad)).rejects.toThrow(TypeError)
    }
    expect(await store.getSyncPassphrase()).toBeNull()
  })

  it('accepts a passphrase of exactly MAX_PASSPHRASE_LENGTH characters', async () => {
    const { store } = await makeStore()
    const longest = 'x'.repeat(MAX_PASSPHRASE_LENGTH)
    await store.setSyncPassphrase(longest)
    expect(await store.getSyncPassphrase()).toBe(longest)
  })

  it('remembers a rejected passphrase by hash, across reopens, until it changes', async () => {
    const { store } = await makeStore('rejected')
    await store.setSyncPassphrase('bad-passphrase-one')
    expect(await store.isSyncPassphraseRejected('bad-passphrase-one')).toBe(false)
    await store.markSyncPassphraseRejected('bad-passphrase-one')
    expect(await store.isSyncPassphraseRejected('bad-passphrase-one')).toBe(true)
    expect(await store.isSyncPassphraseRejected('another-passphrase')).toBe(false)
    // Stored as a hash, never in getMeta or exports.
    expect(JSON.stringify(await store.getMeta())).not.toMatch(/bad-passphrase|Rejected/)
    expect(JSON.stringify(await store.exportAll())).not.toContain('bad-passphrase')
    store.close()

    const { store: reopened } = await makeStore('rejected')
    expect(await reopened.isSyncPassphraseRejected('bad-passphrase-one')).toBe(true)
    // Clearing for another passphrase leaves it; clearing for this one removes it.
    await reopened.clearSyncPassphraseRejected('another-passphrase')
    expect(await reopened.isSyncPassphraseRejected('bad-passphrase-one')).toBe(true)
    await reopened.clearSyncPassphraseRejected('bad-passphrase-one')
    expect(await reopened.isSyncPassphraseRejected('bad-passphrase-one')).toBe(false)

    // Saving a passphrase (even the same one) or removing it clears the marker.
    await reopened.markSyncPassphraseRejected('bad-passphrase-one')
    await reopened.setSyncPassphrase('bad-passphrase-one')
    expect(await reopened.isSyncPassphraseRejected('bad-passphrase-one')).toBe(false)
    await reopened.markSyncPassphraseRejected('bad-passphrase-one')
    await reopened.setSyncPassphrase(null)
    expect(await reopened.isSyncPassphraseRejected('bad-passphrase-one')).toBe(false)
  })

  it('marks only the passphrase that is still saved', async () => {
    const { store } = await makeStore()
    await store.setSyncPassphrase('new-passphrase')
    // A sync that used the old passphrase got its 401 after the change.
    expect(await store.markSyncPassphraseRejected('old-passphrase')).toBe(false)
    expect(await store.isSyncPassphraseRejected('old-passphrase')).toBe(false)
    expect(await store.isSyncPassphraseRejected('new-passphrase')).toBe(false)
    expect(await store.markSyncPassphraseRejected('new-passphrase')).toBe(true)
  })

  it('turns the marker off without Web Crypto instead of failing', async () => {
    const { store } = await makeStore()
    await store.setSyncPassphrase('insecure-context')
    vi.spyOn(globalThis, 'crypto', 'get').mockReturnValue({} as Crypto)
    try {
      expect(await store.markSyncPassphraseRejected('insecure-context')).toBe(false)
      expect(await store.isSyncPassphraseRejected('insecure-context')).toBe(false)
      await expect(store.clearSyncPassphraseRejected('insecure-context')).resolves.toBeUndefined()
    } finally {
      vi.restoreAllMocks()
    }
    expect(await store.isSyncPassphraseRejected('insecure-context')).toBe(false)
  })
})

describe('writes and reads', () => {
  it('records question attempts with updatedAt and deviceId', async () => {
    const { store, clock } = await makeStore()
    clock.set(5_000)
    const rec = await store.recordQuestionAttempt('q-1', { correct: false })
    expect(rec).toEqual({
      id: 'q-1',
      attempts: [{ at: 5_000, correct: false }],
      updatedAt: 5_000,
      deviceId: store.deviceId,
    })
    expect(await store.get('questionProgress', 'q-1')).toEqual(rec)
    expect(await store.get('questionProgress', 'missing')).toBeUndefined()
  })

  it('caps question attempts at the most recent QUESTION_ATTEMPT_CAP', async () => {
    const { store } = await makeStore()
    const total = QUESTION_ATTEMPT_CAP + 5
    for (let i = 0; i < total; i++) {
      await store.recordQuestionAttempt('q-1', { correct: i % 2 === 0, at: 10_000 + i })
    }
    const { attempts } = (await store.get('questionProgress', 'q-1'))!
    expect(attempts).toHaveLength(QUESTION_ATTEMPT_CAP)
    expect(attempts[0].at).toBe(10_000 + 5)
    expect(attempts.at(-1)!.at).toBe(10_000 + total - 1)
  })

  it('keeps attempts in time order even if one arrives late', async () => {
    const { store } = await makeStore()
    await store.recordQuestionAttempt('q-1', { correct: true, at: 300 })
    await store.recordQuestionAttempt('q-1', { correct: false, at: 100 })
    const { attempts } = (await store.get('questionProgress', 'q-1'))!
    expect(attempts.map((a) => a.at)).toEqual([100, 300])
  })

  it('records and caps PBQ attempts and rejects impossible scores', async () => {
    const { store } = await makeStore()
    for (let i = 0; i < PBQ_ATTEMPT_CAP + 3; i++) {
      await store.recordPbqAttempt('pbq-1', { earned: i % 5, possible: 4, at: i })
    }
    const { attempts } = (await store.get('pbqProgress', 'pbq-1'))!
    expect(attempts).toHaveLength(PBQ_ATTEMPT_CAP)
    expect(attempts[0].at).toBe(3)
    await expect(store.recordPbqAttempt('pbq-1', { earned: 5, possible: 4 })).rejects.toThrow(
      RangeError,
    )
    await expect(store.recordPbqAttempt('pbq-1', { earned: 0, possible: 0 })).rejects.toThrow(
      RangeError,
    )
  })

  it('rejects an empty ID', async () => {
    const { store } = await makeStore()
    await expect(store.recordQuestionAttempt('', { correct: true })).rejects.toThrow(TypeError)
  })

  it('saves card scheduler state as an opaque JSON value', async () => {
    const { store } = await makeStore()
    const fsrs = { due: 1_700_000_000_000, stability: 2.5, state: 'Review', log: [{ g: 3 }] }
    await store.saveCardProgress('c-1', fsrs)
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toEqual(fsrs)
  })

  it('merges settings patches and drops keys set to undefined', async () => {
    const { store } = await makeStore()
    expect(await store.getSettings()).toBeUndefined()
    await store.updateSettings({ examDate: '2027-03-01', dailyGoals: { questions: 30 } })
    await store.updateSettings({ newCardLimit: 15 })
    let s = await store.getSettings()
    expect(s).toMatchObject({
      examDate: '2027-03-01',
      dailyGoals: { questions: 30 },
      newCardLimit: 15,
    })
    await store.updateSettings({ examDate: undefined })
    s = await store.getSettings()
    expect(s).not.toHaveProperty('examDate')
    expect(s?.newCardLimit).toBe(15)
  })

  it('tallies activity per local date', async () => {
    const { store } = await makeStore()
    const evening = new Date(2026, 0, 5, 23, 30).getTime()
    const nextMorning = new Date(2026, 0, 6, 0, 15).getTime()
    await store.recordActivity('questions', 1, evening)
    await store.recordActivity('questions', 2, evening)
    await store.recordActivity('cards', 10, evening)
    await store.recordActivity('pbqs', 1, nextMorning)
    const day = await store.get('activity', '2026-01-05')
    expect(day?.byDevice).toEqual({ [store.deviceId]: { questions: 3, cards: 10, pbqs: 0 } })
    expect(activityTotals(day)).toEqual({ questions: 3, cards: 10, pbqs: 0 })
    expect((await store.list('activity')).map((r) => r.id)).toEqual(['2026-01-05', '2026-01-06'])
  })

  it('sums activity across devices', () => {
    const byDevice = {
      a: { questions: 2, cards: 5, pbqs: 0 },
      b: { questions: 1, cards: 0, pbqs: 1 },
    }
    expect(activityTotals({ byDevice })).toEqual({ questions: 3, cards: 5, pbqs: 1 })
    expect(activityTotals(undefined)).toEqual({ questions: 0, cards: 0, pbqs: 0 })
  })

  it('always moves updatedAt forward, even if the clock goes back', async () => {
    const { store, clock } = await makeStore()
    clock.set(9_000)
    await store.recordQuestionAttempt('q-1', { correct: true })
    clock.set(1_000)
    const rec = await store.recordQuestionAttempt('q-1', { correct: true })
    expect(rec.updatedAt).toBe(9_001)
  })

  it('lists records ordered by ID', async () => {
    const { store } = await makeStore()
    for (const id of ['q-3', 'q-1', 'q-2']) await store.recordQuestionAttempt(id, { correct: true })
    expect((await store.list('questionProgress')).map((r) => r.id)).toEqual(['q-1', 'q-2', 'q-3'])
  })
})

describe('localDateKey', () => {
  it('formats the local calendar date', () => {
    expect(localDateKey(new Date(2026, 11, 1, 8).getTime())).toBe('2026-12-01')
  })
})

/** Writes one record of every kind. */
async function seed(store: ProgressStore) {
  await store.recordQuestionAttempt('q-1', { correct: true, at: 100 })
  await store.saveCardProgress('c-1', { due: 123, nested: { reps: [1, 2] }, flag: null })
  await store.recordPbqAttempt('pbq-1', { earned: 3, possible: 4, at: 200 })
  await store.updateSettings({ examDate: '2027-03-01', dailyGoals: { cards: 50 } })
  await store.recordActivity('questions', 1, 100)
}

describe('export and import', () => {
  it('round-trips every store through JSON into another device', async () => {
    const { store: a, clock } = await makeStore('a')
    await seed(a)
    clock.set(7_777)
    const blob = await a.exportAll()
    expect(blob).toMatchObject({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 7_777,
      deviceId: a.deviceId,
    })

    const { store: b } = await makeStore('b')
    await b.importAll(JSON.parse(JSON.stringify(blob)))
    const back = await b.exportAll()
    expect(back.records).toEqual(blob.records)
    // The importing device keeps its own identity.
    expect(b.deviceId).not.toBe(a.deviceId)
    expect((await b.getMeta()).deviceId).toBe(b.deviceId)
  })

  it('replaces existing records on import', async () => {
    const { store: a } = await makeStore('a')
    await a.recordQuestionAttempt('only-in-a', { correct: true })
    const blob = await a.exportAll()

    const { store: b } = await makeStore('b')
    await b.recordQuestionAttempt('only-in-b', { correct: true })
    await b.importAll(blob)
    expect((await b.list('questionProgress')).map((r) => r.id)).toEqual(['only-in-a'])
  })

  it('rejects malformed blobs and leaves the store untouched', async () => {
    const { store } = await makeStore()
    await seed(store)
    const before = await store.exportAll()
    const bad: unknown[] = [
      null,
      { format: 'other' },
      { ...before, schemaVersion: SCHEMA_VERSION + 1 },
      { ...before, schemaVersion: 0 },
      { ...before, records: { ...before.records, questionProgress: 'nope' } },
      {
        ...before,
        records: {
          ...before.records,
          questionProgress: [{ id: 'q', updatedAt: 1, deviceId: 'd' }],
        },
      },
      { ...before, records: { ...before.records, activity: [{ id: 'x', updatedAt: 'now' }] } },
    ]
    for (const blob of bad) {
      await expect(store.importAll(blob)).rejects.toThrow(ProgressImportError)
      await expect(store.mergeRecords(blob)).rejects.toThrow(ProgressImportError)
    }
    expect((await store.exportAll()).records).toEqual(before.records)
  })

  it('treats stores missing from the blob as empty', () => {
    const parsed = parseProgressExport({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 1,
      deviceId: 'd',
      records: {},
    })
    expect(parsed.records.cardProgress).toEqual([])
  })
})

describe('mergeRecords', () => {
  it('applies only remote records newer than the local copy', async () => {
    const { store } = await makeStore()
    await store.saveCardProgress('c-1', 'local') // updatedAt 1000
    const blob: ProgressExport = {
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 0,
      deviceId: 'remote',
      records: {
        questionProgress: [],
        cardProgress: [
          { id: 'c-1', fsrs: 'older', updatedAt: 999, deviceId: 'remote' },
          { id: 'c-2', fsrs: 'new', updatedAt: 5, deviceId: 'remote' },
        ],
        pbqProgress: [],
        settings: [],
        activity: [],
        flags: [],
        readProgress: [],
        favourites: [],
      },
    }
    expect(await store.mergeRecords(blob)).toEqual({ applied: 1, skipped: 1 })
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toBe('local')
    expect((await store.get('cardProgress', 'c-2'))?.deviceId).toBe('remote')
  })

  it('keeps attempts from an older remote history (union by timestamp)', async () => {
    const { store } = await makeStore()
    await store.recordQuestionAttempt('q-1', { correct: true, at: 1 }) // updatedAt 1000
    const blob: ProgressExport = {
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 0,
      deviceId: 'remote',
      records: {
        questionProgress: [
          { id: 'q-1', attempts: [{ at: 2, correct: false }], updatedAt: 999, deviceId: 'remote' },
        ],
        cardProgress: [],
        pbqProgress: [],
        settings: [],
        activity: [],
        flags: [],
        readProgress: [],
        favourites: [],
      },
    }
    expect(await store.mergeRecords(blob)).toEqual({ applied: 1, skipped: 0 })
    const q = await store.get('questionProgress', 'q-1')
    expect(q?.attempts).toEqual([
      { at: 1, correct: true },
      { at: 2, correct: false },
    ])
    // The local version is newer, so its stamp stays.
    expect(q).toMatchObject({ updatedAt: 1_000, deviceId: store.deviceId })
    // Merging the same blob again changes nothing.
    expect(await store.mergeRecords(blob)).toEqual({ applied: 0, skipped: 1 })
  })

  it('loses no attempts when two devices answer the same question offline', async () => {
    const { store: a, clock: clockA } = await makeStore('a', 1_000)
    const { store: b, clock: clockB } = await makeStore('b', 1_000)
    clockA.set(10_000)
    await a.recordQuestionAttempt('q-1', { correct: false })
    await a.recordPbqAttempt('p-1', { earned: 1, possible: 4 })
    clockB.set(20_000)
    await b.recordQuestionAttempt('q-1', { correct: true })
    await b.recordPbqAttempt('p-1', { earned: 4, possible: 4 })
    clockA.set(30_000)
    await a.recordQuestionAttempt('q-1', { correct: true })

    await a.mergeRecords(await b.exportAll())
    await b.mergeRecords(await a.exportAll())

    const recordsA = (await a.exportAll()).records
    expect(recordsA).toEqual((await b.exportAll()).records)
    expect(recordsA.questionProgress[0].attempts.map((x) => x.at)).toEqual([10_000, 20_000, 30_000])
    expect(recordsA.pbqProgress[0].attempts.map((x) => x.earned)).toEqual([1, 4])
    expect(await a.mergeRecords(await b.exportAll())).toMatchObject({ applied: 0 })
    expect(await b.mergeRecords(await a.exportAll())).toMatchObject({ applied: 0 })
  })

  it('caps a merged attempt history, keeping the newest', async () => {
    const { store: a } = await makeStore('a')
    const { store: b } = await makeStore('b')
    for (let i = 0; i < QUESTION_ATTEMPT_CAP; i++) {
      await a.recordQuestionAttempt('q-1', { correct: true, at: 2 * i })
      await b.recordQuestionAttempt('q-1', { correct: false, at: 2 * i + 1 })
    }
    await a.mergeRecords(await b.exportAll())
    const attempts = (await a.get('questionProgress', 'q-1'))!.attempts
    expect(attempts).toHaveLength(QUESTION_ATTEMPT_CAP)
    expect(attempts[0].at).toBe(QUESTION_ATTEMPT_CAP)
    expect(attempts.at(-1)!.at).toBe(2 * QUESTION_ATTEMPT_CAP - 1)
  })

  it('breaks updatedAt ties by deviceId', async () => {
    const { store } = await makeStore()
    await store.saveCardProgress('c-1', 'local') // updatedAt 1000
    const tie = (deviceId: string): ProgressExport => ({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 0,
      deviceId,
      records: {
        questionProgress: [],
        cardProgress: [{ id: 'c-1', fsrs: deviceId, updatedAt: 1_000, deviceId }],
        pbqProgress: [],
        settings: [],
        activity: [],
        flags: [],
        readProgress: [],
        favourites: [],
      },
    })
    // Device IDs are UUIDs (hex), so '0' sorts below and 'z' above any of them.
    expect(await store.mergeRecords(tie('0'))).toEqual({ applied: 0, skipped: 1 })
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toBe('local')
    expect(await store.mergeRecords(tie('z'))).toEqual({ applied: 1, skipped: 0 })
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toBe('z')
  })

  it('converges two devices that studied independently', async () => {
    const { store: a, clock: clockA } = await makeStore('a', 1_000)
    const { store: b, clock: clockB } = await makeStore('b', 1_000)
    await seed(a)
    await b.recordQuestionAttempt('q-2', { correct: false })
    // Same card reviewed on both; B's review is later.
    clockA.set(2_000)
    await a.saveCardProgress('c-1', { reviewedOn: 'a' })
    clockB.set(3_000)
    await b.saveCardProgress('c-1', { reviewedOn: 'b' })
    // Same settings record edited at the same ms on both.
    clockA.set(4_000)
    clockB.set(4_000)
    await a.updateSettings({ newCardLimit: 10 })
    await b.updateSettings({ newCardLimit: 30 })

    await a.mergeRecords(await b.exportAll())
    await b.mergeRecords(await a.exportAll())

    const recordsA = (await a.exportAll()).records
    const recordsB = (await b.exportAll()).records
    expect(recordsA).toEqual(recordsB)
    expect(recordsA.questionProgress.map((r) => r.id)).toEqual(['q-1', 'q-2'])
    expect(recordsA.cardProgress[0].fsrs).toEqual({ reviewedOn: 'b' })
    const tieWinner = a.deviceId > b.deviceId ? 10 : 30
    expect(recordsA.settings[0].newCardLimit).toBe(tieWinner)

    // A second round changes nothing.
    expect(await a.mergeRecords(await b.exportAll())).toMatchObject({ applied: 0 })
  })

  it('never touches device-local meta', async () => {
    const { store: a } = await makeStore('a')
    const { store: b } = await makeStore('b')
    await seed(b)
    await a.setLastSyncAt(5)
    const metaBefore = await a.getMeta()
    await a.mergeRecords(await b.exportAll())
    await a.importAll(await b.exportAll())
    expect(await a.getMeta()).toEqual(metaBefore)
  })
})

describe('subscribe', () => {
  it('notifies after writes, merges and imports until unsubscribed', async () => {
    const { store } = await makeStore('a')
    const { store: other } = await makeStore('b')
    await other.recordQuestionAttempt('q-9', { correct: true })
    const changes: StoreChange[] = []
    const unsubscribe = store.subscribe((c) => changes.push(c))

    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.mergeRecords(await other.exportAll())
    await store.importAll(await other.exportAll())
    expect(changes[0]).toEqual({ store: 'questionProgress', id: 'q-1' })
    expect(changes[1]).toEqual({ store: 'questionProgress' })
    expect(changes.slice(2).map((c) => c.store)).toEqual([
      'questionProgress',
      'cardProgress',
      'pbqProgress',
      'settings',
      'activity',
      'flags',
      'readProgress',
      'favourites',
    ])

    unsubscribe()
    await store.recordQuestionAttempt('q-1', { correct: true })
    expect(changes).toHaveLength(10)
  })
})

describe('schema upgrades', () => {
  // A hypothetical v2 that gives settings an explicit newCardLimit of 20.
  const withDefault = <T extends object>(s: T) => ({ newCardLimit: 20, ...s })
  const v2: Migration = {
    version: SCHEMA_VERSION + 1,
    async upgrade(_db, tx) {
      let cursor = await tx.objectStore('settings').openCursor()
      while (cursor) {
        await cursor.update(withDefault(cursor.value))
        cursor = await cursor.continue()
      }
    },
    upgradeExport(records) {
      return { ...records, settings: (records.settings ?? []).map((r) => withDefault(r as object)) }
    },
  }

  it('runs new migrations on open, keeping data and device ID', async () => {
    const { store } = await makeStore('up')
    await store.updateSettings({ examDate: '2027-03-01' })
    const { deviceId } = store
    const v1Blob = await store.exportAll()
    store.close()

    const upgraded = await openProgressStore({ dbName: 'up', migrations: [...migrations, v2] })
    open.push(upgraded)
    expect(await upgraded.getMeta()).toMatchObject({ deviceId, schemaVersion: SCHEMA_VERSION + 1 })
    expect(await upgraded.getSettings()).toMatchObject({
      examDate: '2027-03-01',
      newCardLimit: 20,
    })

    // A v1 backup is upgraded on the way in.
    await upgraded.updateSettings({ newCardLimit: undefined })
    await upgraded.importAll(v1Blob)
    expect((await upgraded.getSettings())?.newCardLimit).toBe(20)
    expect((await upgraded.exportAll()).schemaVersion).toBe(SCHEMA_VERSION + 1)
  })

  it('merges an export from an older schema version', async () => {
    const { store: old, clock } = await makeStore('old-device', 1_000)
    clock.set(5_000)
    await old.updateSettings({ examDate: '2027-06-01' })
    await old.recordQuestionAttempt('q-1', { correct: false })
    const v1Blob = await old.exportAll()
    expect(v1Blob.schemaVersion).toBe(SCHEMA_VERSION)

    const upgraded = await openProgressStore({
      dbName: 'new-device',
      migrations: [...migrations, v2],
      now: () => 5_000,
    })
    open.push(upgraded)
    expect(await upgraded.mergeRecords(v1Blob)).toEqual({ applied: 2, skipped: 0 })
    expect(await upgraded.getSettings()).toMatchObject({
      examDate: '2027-06-01',
      newCardLimit: 20,
      deviceId: old.deviceId,
    })
    expect((await upgraded.get('questionProgress', 'q-1'))?.attempts).toHaveLength(1)
  })

  it('rolls back a migration that fails part way', async () => {
    const { store } = await makeStore('broken')
    await store.recordQuestionAttempt('q-1', { correct: true })
    await store.recordQuestionAttempt('q-2', { correct: true })
    const before = (await store.exportAll()).records
    store.close()

    const broken: Migration = {
      version: SCHEMA_VERSION + 1,
      async upgrade(_db, tx) {
        const cursor = await tx.objectStore('questionProgress').openCursor()
        await cursor!.update({ ...cursor!.value, attempts: [] })
        throw new Error('migration bug')
      },
    }
    await expect(
      openProgressStore({ dbName: 'broken', migrations: [...migrations, broken] }),
    ).rejects.toThrow('migration bug')

    const { store: reopened } = await makeStore('broken')
    expect((await reopened.getMeta()).schemaVersion).toBe(SCHEMA_VERSION)
    expect((await reopened.exportAll()).records).toEqual(before)
  })

  it('runs every migration on a fresh database', async () => {
    const fresh = await openProgressStore({ dbName: 'fresh', migrations: [...migrations, v2] })
    open.push(fresh)
    expect((await fresh.getMeta()).schemaVersion).toBe(SCHEMA_VERSION + 1)
    expect(await fresh.list('questionProgress')).toEqual([])
  })
})

describe('getProgressStore', () => {
  it('opens the shared store once', async () => {
    const first = getProgressStore()
    expect(getProgressStore()).toBe(first)
    open.push(await first)
  })

  it('retries after a failed open', async () => {
    // A database already at a newer schema can't be opened by this version.
    const newer = await openProgressStore({
      dbName: DEFAULT_DB_NAME,
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    newer.close()
    const failed = getProgressStore()
    await expect(failed).rejects.toThrow()

    globalThis.indexedDB = new IDBFactory()
    const retry = getProgressStore()
    expect(retry).not.toBe(failed)
    open.push(await retry)
  })

  it('opens a fresh store after the shared one closes', async () => {
    const first = await getProgressStore()
    first.close()
    const second = await getProgressStore()
    open.push(second)
    expect(second).not.toBe(first)
    expect(second.closed).toBe(false)
  })
})

describe('closing', () => {
  it('fails every call on a closed store', async () => {
    const { store } = await makeStore()
    store.close()
    expect(store.closed).toBe(true)
    await expect(store.get('settings', 'settings')).rejects.toThrow(ProgressStoreClosedError)
    await expect(store.recordQuestionAttempt('q', { correct: true })).rejects.toThrow(
      ProgressStoreClosedError,
    )
    await expect(store.exportAll()).rejects.toThrow(ProgressStoreClosedError)
  })

  it('closes itself and asks for a reload when another tab upgrades the schema', async () => {
    const onClosed = vi.fn()
    const old = await openProgressStore({ dbName: 'vc', onClosed })
    open.push(old)
    const changes: StoreChange[] = []
    old.subscribe((c) => changes.push(c))

    const upgraded = await openProgressStore({
      dbName: 'vc',
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    open.push(upgraded)

    expect(old.closed).toBe(true)
    expect(onClosed).toHaveBeenCalledTimes(1)
    expect(changes).toEqual([{ store: 'meta' }])
    await expect(old.list('questionProgress')).rejects.toThrow(/Reload the page/)
  })

  const v2Noop: Migration = { version: SCHEMA_VERSION + 1, upgrade() {} }

  /** A tab running an old build: it holds the database open and ignores versionchange. */
  async function oldTab(dbName: string) {
    ;(await openProgressStore({ dbName })).close() // create the current schema
    return openDB(dbName, SCHEMA_VERSION)
  }

  it('waits out a transient block and opens once the other tab lets go', async () => {
    // An old tab that doesn't close its connection on versionchange.
    const stubborn = await oldTab('transient')
    let release: () => void = () => {}
    const blockedSeen = new Promise<void>((r) => (release = r))
    const onBlocked = vi.fn(() => release())
    const attempt = openProgressStore({
      dbName: 'transient',
      migrations: [...migrations, v2Noop],
      onBlocked,
      blockedTimeoutMs: 5_000,
    })

    await blockedSeen
    stubborn.close() // the other tab closes a moment later
    const store = await attempt
    open.push(store)
    expect(onBlocked).toHaveBeenCalled()
    expect(store.closed).toBe(false)
    expect((await store.getMeta()).schemaVersion).toBe(SCHEMA_VERSION + 1)
  })

  it('fails with a clear error after the timeout when the block persists', async () => {
    const stubborn = await oldTab('persistent')
    const onBlocked = vi.fn()
    const attempt = openProgressStore({
      dbName: 'persistent',
      migrations: [...migrations, v2Noop],
      onBlocked,
      blockedTimeoutMs: 50,
    })
    await expect(attempt).rejects.toThrow(ProgressStoreBlockedError)
    await expect(attempt).rejects.toThrow(/Close the other tabs/)
    expect(onBlocked).toHaveBeenCalled()

    // When the tab finally closes, the upgrade still completes, so the next
    // open works straight away.
    stubborn.close()
    await vi.waitFor(async () => {
      const store = await openProgressStore({
        dbName: 'persistent',
        migrations: [...migrations, v2Noop],
      })
      open.push(store)
      expect((await store.getMeta()).schemaVersion).toBe(SCHEMA_VERSION + 1)
    })
  })

  it('still notifies and clears listeners when onClosed throws', async () => {
    const store = await openProgressStore({
      dbName: 'throwing',
      onClosed: () => {
        throw new Error('listener bug')
      },
    })
    const listener = vi.fn()
    store.subscribe(listener)
    expect(() => store.close()).toThrow('listener bug')
    expect(store.closed).toBe(true)
    expect(listener).toHaveBeenCalledWith({ store: 'meta' })
    listener.mockClear()
    store.close() // already closed: a no-op
    expect(listener).not.toHaveBeenCalled()
  })

  it('explains when the saved data is from a newer app version', async () => {
    const newer = await openProgressStore({
      dbName: 'newer',
      migrations: [...migrations, { version: SCHEMA_VERSION + 1, upgrade() {} }],
    })
    newer.close()
    await expect(openProgressStore({ dbName: 'newer' })).rejects.toThrow(ProgressStoreOutdatedError)
  })

  it('closes the database when meta is missing', async () => {
    // A database at the current version with no meta record.
    const raw = await openDB('no-meta', SCHEMA_VERSION, {
      upgrade(db) {
        db.createObjectStore('meta')
      },
    })
    raw.close()
    const onClosed = vi.fn()
    await expect(openProgressStore({ dbName: 'no-meta', onClosed })).rejects.toThrow(/meta/)

    // A connection left open would receive this upgrade's versionchange event.
    const next = await openDB('no-meta', SCHEMA_VERSION + 1)
    next.close()
    expect(onClosed).not.toHaveBeenCalled()
  })
})

describe('input checks', () => {
  it('rejects non-finite numbers', async () => {
    const { store } = await makeStore()
    for (const bad of [NaN, Infinity, -Infinity]) {
      await expect(store.recordActivity('cards', bad)).rejects.toThrow(RangeError)
      await expect(store.recordActivity('cards', 1, bad)).rejects.toThrow(RangeError)
      await expect(store.recordQuestionAttempt('q', { correct: true, at: bad })).rejects.toThrow(
        RangeError,
      )
      await expect(store.recordPbqAttempt('p', { earned: bad, possible: 4 })).rejects.toThrow(
        RangeError,
      )
      await expect(store.recordPbqAttempt('p', { earned: 1, possible: bad })).rejects.toThrow(
        RangeError,
      )
      await expect(store.setLastSyncAt(bad)).rejects.toThrow(RangeError)
    }
    expect(await store.list('activity')).toEqual([])
  })

  it('rejects negative or fractional activity counts and unknown kinds', async () => {
    const { store } = await makeStore()
    await expect(store.recordActivity('cards', -1)).rejects.toThrow(RangeError)
    await expect(store.recordActivity('cards', 1.5)).rejects.toThrow(RangeError)
    await expect(store.recordActivity('cards', 1, 1.5)).rejects.toThrow(RangeError)
    await expect(store.recordActivity('__proto__' as unknown as ActivityKind, 1)).rejects.toThrow(
      RangeError,
    )
    expect(await store.list('activity')).toEqual([])
  })

  it('rejects out-of-range PBQ scores and over-long IDs', async () => {
    const { store } = await makeStore()
    await expect(store.recordPbqAttempt('p', { earned: -1, possible: 4 })).rejects.toThrow(
      RangeError,
    )
    await expect(store.recordPbqAttempt('p', { earned: 5, possible: 4 })).rejects.toThrow(
      RangeError,
    )
    await expect(
      store.recordQuestionAttempt('x'.repeat(MAX_ID_LENGTH + 1), { correct: true }),
    ).rejects.toThrow(TypeError)
  })

  it('validates settings', async () => {
    const { store } = await makeStore()
    const bad: Partial<SettingsFields>[] = [
      { newCardLimit: -1 },
      { newCardLimit: 2.5 },
      { newCardLimit: MAX_NEW_CARD_LIMIT + 1 },
      { examDate: 'next week' },
      { examDate: '2026-02-30' },
      { dailyGoals: { cards: -3 } },
    ]
    for (const patch of bad) {
      await expect(store.updateSettings(patch)).rejects.toThrow(RangeError)
    }
    await expect(
      store.updateSettings({ theme: 'dark' } as unknown as Partial<SettingsFields>),
    ).rejects.toThrow(TypeError)
    expect(await store.getSettings()).toBeUndefined()
    await store.updateSettings({ newCardLimit: MAX_NEW_CARD_LIMIT, dailyGoals: { cards: 0 } })
    expect(await store.getSettings()).toMatchObject({ newCardLimit: MAX_NEW_CARD_LIMIT })
  })

  it('rejects card scheduler state that is not plain JSON', async () => {
    const { store } = await makeStore()
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const bad: unknown[] = [
      undefined,
      { due: new Date(0) },
      { stability: NaN },
      { fn: () => 1 },
      new Map(),
      [1, undefined],
      cyclic,
    ]
    for (const fsrs of bad) {
      await expect(store.saveCardProgress('c', fsrs as JsonValue)).rejects.toThrow(TypeError)
    }
    expect(await store.list('cardProgress')).toEqual([])
  })
})

describe('activity sync', () => {
  it('keeps both tallies when two devices study the same day', async () => {
    const { store: a } = await makeStore('a', 1_000)
    const { store: b } = await makeStore('b', 2_000)
    const today = new Date(2026, 0, 5, 12).getTime()
    await a.recordActivity('questions', 5, today)
    await b.recordActivity('questions', 3, today)
    await b.recordActivity('cards', 7, today)

    await a.mergeRecords(await b.exportAll())
    await b.mergeRecords(await a.exportAll())

    const dayA = await a.get('activity', '2026-01-05')
    expect(dayA).toEqual(await b.get('activity', '2026-01-05'))
    expect(dayA?.byDevice).toEqual({
      [a.deviceId]: { questions: 5, cards: 0, pbqs: 0 },
      [b.deviceId]: { questions: 3, cards: 7, pbqs: 0 },
    })
    expect(activityTotals(dayA)).toEqual({ questions: 8, cards: 7, pbqs: 0 })

    // A keeps studying; the merged record still grows only A's entry.
    await a.recordActivity('questions', 1, today)
    expect(await b.mergeRecords(await a.exportAll())).toMatchObject({ applied: 1 })
    expect(activityTotals(await b.get('activity', '2026-01-05')).questions).toBe(9)
    expect(await a.mergeRecords(await b.exportAll())).toMatchObject({ applied: 0 })
  })
})

describe('answerQuestion', () => {
  const at = new Date(2026, 0, 15, 12).getTime()

  it('appends the attempt and counts one question activity together', async () => {
    const { store } = await makeStore('answer', at)
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    await store.answerQuestion('q-1.1-001', { correct: false, at })
    const r = await store.answerQuestion('q-1.1-001', { correct: true, at: at + 1 })
    expect(r.attempts).toEqual([
      { at, correct: false },
      { at: at + 1, correct: true },
    ])
    expect(await store.get('questionProgress', 'q-1.1-001')).toEqual(r)
    expect(activityTotals(await store.get('activity', localDateKey(at)))).toEqual({
      questions: 2,
      cards: 0,
      pbqs: 0,
    })
    expect(changes).toContainEqual({ store: 'questionProgress', id: 'q-1.1-001' })
    expect(changes).toContainEqual({ store: 'activity', id: localDateKey(at) })
  })

  it('defaults to now and keeps the last QUESTION_ATTEMPT_CAP attempts', async () => {
    const { store, clock } = await makeStore('answer-cap', at)
    for (let i = 0; i < QUESTION_ATTEMPT_CAP + 3; i++) {
      clock.set(at + i)
      await store.answerQuestion('q-1', { correct: i % 2 === 0 })
    }
    const r = await store.get('questionProgress', 'q-1')
    expect(r?.attempts).toHaveLength(QUESTION_ATTEMPT_CAP)
    expect(r?.attempts[0].at).toBe(at + 3)
    expect(activityTotals(await store.get('activity', localDateKey(at))).questions).toBe(
      QUESTION_ATTEMPT_CAP + 3,
    )
  })

  it('rejects bad input and writes nothing', async () => {
    const { store } = await makeStore('answer-bad', at)
    await expect(store.answerQuestion('', { correct: true })).rejects.toThrow(TypeError)
    await expect(
      store.answerQuestion('q-1', { correct: 'yes' as unknown as boolean }),
    ).rejects.toThrow(TypeError)
    await expect(store.answerQuestion('q-1', { correct: true, at: -1 })).rejects.toThrow(RangeError)
    expect(await store.list('questionProgress')).toEqual([])
    expect(await store.list('activity')).toEqual([])
  })

  it.each(['activity', 'questionProgress'])(
    'writes neither record when the %s write fails',
    async (failing) => {
      const { store } = await makeStore(`answer-abort-${failing}`, at)
      await store.answerQuestion('q-1', { correct: false, at })
      const before = {
        question: await store.get('questionProgress', 'q-1'),
        activity: await store.list('activity'),
      }
      const put = IDBObjectStore.prototype.put
      const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof put>
      ) {
        if (this.name === failing) throw new Error('disk full')
        return put.apply(this, args)
      })
      try {
        await expect(store.answerQuestion('q-1', { correct: true, at: at + 1 })).rejects.toThrow(
          'disk full',
        )
      } finally {
        spy.mockRestore()
      }
      expect(await store.get('questionProgress', 'q-1')).toEqual(before.question)
      expect(await store.list('activity')).toEqual(before.activity)
      expect(activityTotals(before.activity[0]).questions).toBe(1)
    },
  )

  it('runs concurrent answers to one question one after another', async () => {
    const { store } = await makeStore('answer-race', at)
    await Promise.all([
      store.answerQuestion('q-1', { correct: true, at }),
      store.answerQuestion('q-1', { correct: false, at: at + 1 }),
    ])
    expect((await store.get('questionProgress', 'q-1'))?.attempts).toHaveLength(2)
    expect(activityTotals(await store.get('activity', localDateKey(at))).questions).toBe(2)
  })

  it('rejects once the store is closed', async () => {
    const { store } = await makeStore('answer-closed', at)
    store.close()
    await expect(store.answerQuestion('q-1', { correct: true })).rejects.toThrow(
      ProgressStoreClosedError,
    )
  })
})

describe('submitPbqAttempt', () => {
  const at = new Date(2026, 0, 15, 12).getTime()

  it('appends the result and counts one PBQ activity together', async () => {
    const { store } = await makeStore('pbq-submit', at)
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    await store.submitPbqAttempt('pbq-match-001', { earned: 1, possible: 4, at })
    const r = await store.submitPbqAttempt('pbq-match-001', { earned: 3, possible: 4, at: at + 1 })
    expect(r.attempts).toEqual([
      { at, earned: 1, possible: 4 },
      { at: at + 1, earned: 3, possible: 4 },
    ])
    expect(await store.get('pbqProgress', 'pbq-match-001')).toEqual(r)
    expect(activityTotals(await store.get('activity', localDateKey(at)))).toEqual({
      questions: 0,
      cards: 0,
      pbqs: 2,
    })
    expect(changes).toContainEqual({ store: 'pbqProgress', id: 'pbq-match-001' })
    expect(changes).toContainEqual({ store: 'activity', id: localDateKey(at) })
  })

  it('is idempotent for a retry of the same result, writing and emitting nothing', async () => {
    const { store } = await makeStore('pbq-submit-retry', at)
    const first = await store.submitPbqAttempt('pbq-1', { earned: 2, possible: 3, at })
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    const again = await store.submitPbqAttempt('pbq-1', { earned: 2, possible: 3, at })
    expect(again).toEqual(first)
    expect(await store.get('pbqProgress', 'pbq-1')).toEqual(first)
    expect(activityTotals(await store.get('activity', localDateKey(at))).pbqs).toBe(1)
    expect(changes).toEqual([])

    // A different score or time is a new attempt.
    await store.submitPbqAttempt('pbq-1', { earned: 3, possible: 3, at })
    await store.submitPbqAttempt('pbq-1', { earned: 2, possible: 3, at: at + 1 })
    expect((await store.get('pbqProgress', 'pbq-1'))?.attempts).toHaveLength(3)
    expect(activityTotals(await store.get('activity', localDateKey(at))).pbqs).toBe(3)
  })

  it('accepts a zero score', async () => {
    const { store } = await makeStore('pbq-submit-zero', at)
    const r = await store.submitPbqAttempt('pbq-1', { earned: 0, possible: 3, at })
    expect(r.attempts).toEqual([{ at, earned: 0, possible: 3 }])
    expect(activityTotals(await store.get('activity', localDateKey(at))).pbqs).toBe(1)
  })

  it('defaults to now and keeps the last PBQ_ATTEMPT_CAP attempts', async () => {
    const { store, clock } = await makeStore('pbq-submit-cap', at)
    for (let i = 0; i < PBQ_ATTEMPT_CAP + 3; i++) {
      clock.set(at + i)
      await store.submitPbqAttempt('pbq-1', { earned: i % 5, possible: 4 })
    }
    const r = await store.get('pbqProgress', 'pbq-1')
    expect(r?.attempts).toHaveLength(PBQ_ATTEMPT_CAP)
    expect(r?.attempts[0].at).toBe(at + 3)
    expect(activityTotals(await store.get('activity', localDateKey(at))).pbqs).toBe(
      PBQ_ATTEMPT_CAP + 3,
    )
  })

  it('rejects bad input and writes nothing', async () => {
    const { store } = await makeStore('pbq-submit-bad', at)
    await expect(store.submitPbqAttempt('', { earned: 1, possible: 2 })).rejects.toThrow(TypeError)
    for (const [earned, possible] of [
      [3, 2],
      [-1, 2],
      [0, 0],
      [Number.NaN, 2],
      [1, Number.POSITIVE_INFINITY],
    ]) {
      await expect(store.submitPbqAttempt('pbq-1', { earned, possible })).rejects.toThrow(
        RangeError,
      )
    }
    await expect(
      store.submitPbqAttempt('pbq-1', { earned: 1, possible: 2, at: -1 }),
    ).rejects.toThrow(RangeError)
    expect(await store.list('pbqProgress')).toEqual([])
    expect(await store.list('activity')).toEqual([])
  })

  it.each(['activity', 'pbqProgress'])(
    'writes neither record when the %s write fails',
    async (failing) => {
      const { store } = await makeStore(`pbq-submit-abort-${failing}`, at)
      await store.submitPbqAttempt('pbq-1', { earned: 1, possible: 2, at })
      const before = {
        pbq: await store.get('pbqProgress', 'pbq-1'),
        activity: await store.list('activity'),
      }
      const put = IDBObjectStore.prototype.put
      const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<typeof put>
      ) {
        if (this.name === failing) throw new Error('disk full')
        return put.apply(this, args)
      })
      try {
        await expect(
          store.submitPbqAttempt('pbq-1', { earned: 2, possible: 2, at: at + 1 }),
        ).rejects.toThrow('disk full')
      } finally {
        spy.mockRestore()
      }
      expect(await store.get('pbqProgress', 'pbq-1')).toEqual(before.pbq)
      expect(await store.list('activity')).toEqual(before.activity)
      expect(activityTotals(before.activity[0]).pbqs).toBe(1)
    },
  )

  it('runs concurrent submissions of one PBQ one after another', async () => {
    const { store } = await makeStore('pbq-submit-race', at)
    await Promise.all([
      store.submitPbqAttempt('pbq-1', { earned: 1, possible: 2, at }),
      store.submitPbqAttempt('pbq-1', { earned: 2, possible: 2, at: at + 1 }),
    ])
    expect((await store.get('pbqProgress', 'pbq-1'))?.attempts).toHaveLength(2)
    expect(activityTotals(await store.get('activity', localDateKey(at))).pbqs).toBe(2)
  })

  it('round-trips through export and import', async () => {
    const { store } = await makeStore('pbq-submit-export', at)
    await store.submitPbqAttempt('pbq-1', { earned: 1, possible: 3, at })
    const blob = await store.exportAll()
    const { store: other } = await makeStore('pbq-submit-import', at)
    await other.importAll(blob)
    expect(await other.list('pbqProgress')).toEqual(await store.list('pbqProgress'))
    expect(await other.list('activity')).toEqual(await store.list('activity'))
  })

  it('rejects once the store is closed', async () => {
    const { store } = await makeStore('pbq-submit-closed', at)
    store.close()
    await expect(store.submitPbqAttempt('pbq-1', { earned: 1, possible: 2 })).rejects.toThrow(
      ProgressStoreClosedError,
    )
  })
})

describe('reviewCardProgress', () => {
  const at = new Date(2026, 0, 15, 12).getTime()
  const bump = (prev: JsonValue | undefined): JsonValue => ({
    reps: ((prev as { reps?: number } | undefined)?.reps ?? 0) + 1,
  })

  it('replaces the card state and counts one card activity together', async () => {
    const { store } = await makeStore('review', at)
    const seen: (JsonValue | undefined)[] = []
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    const track = (prev: JsonValue | undefined) => {
      seen.push(prev)
      return bump(prev)
    }
    await store.reviewCardProgress('c-1', track, at)
    const r = await store.reviewCardProgress('c-1', track, at)
    expect(seen).toEqual([undefined, { reps: 1 }])
    expect(r.fsrs).toEqual({ reps: 2 })
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toEqual({ reps: 2 })
    expect(activityTotals(await store.get('activity', localDateKey(at))).cards).toBe(2)
    expect(changes).toContainEqual({ store: 'cardProgress', id: 'c-1' })
    expect(changes).toContainEqual({ store: 'activity', id: localDateKey(at) })
  })

  it('writes nothing when build throws or returns non-JSON', async () => {
    const { store } = await makeStore('review-fail', at)
    await store.saveCardProgress('c-1', { reps: 1 })
    const fail = () => {
      throw new Error('stale')
    }
    await expect(store.reviewCardProgress('c-1', fail, at)).rejects.toThrow('stale')
    const notJson = () => ({ due: new Date(at) }) as unknown as JsonValue
    await expect(store.reviewCardProgress('c-1', notJson, at)).rejects.toThrow(TypeError)
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toEqual({ reps: 1 })
    expect(await store.get('activity', localDateKey(at))).toBeUndefined()
  })

  it('runs concurrent reviews of one card one after another', async () => {
    const { store } = await makeStore('review-race', at)
    await Promise.all([
      store.reviewCardProgress('c-1', bump, at),
      store.reviewCardProgress('c-1', bump, at),
    ])
    expect((await store.get('cardProgress', 'c-1'))?.fsrs).toEqual({ reps: 2 })
    expect(activityTotals(await store.get('activity', localDateKey(at))).cards).toBe(2)
  })
})

describe('flags', () => {
  it('saves, keeps createdAt while open, and reopens a resolved flag', async () => {
    const { store, clock } = await makeStore('flags', 1_000)
    const first = await store.saveFlag('q-1', { reason: 'typo', note: 'recieve' })
    expect(first).toMatchObject({ reason: 'typo', note: 'recieve', createdAt: 1_000 })
    expect(first.resolved).toBe(false)

    clock.set(2_000)
    const edited = await store.saveFlag('q-1', { reason: 'unclear' })
    expect(edited).toMatchObject({ reason: 'unclear', note: '', createdAt: 1_000 })

    clock.set(3_000)
    expect((await store.setFlagResolved('q-1', true)).resolved).toBe(true)
    clock.set(4_000)
    const again = await store.saveFlag('q-1', { reason: 'other' })
    expect(again).toMatchObject({ resolved: false, createdAt: 4_000 })
  })

  it('validates input and rejects resolving a missing flag', async () => {
    const { store } = await makeStore('flags-bad')
    await expect(store.saveFlag('q-1', { reason: 'rude' as never })).rejects.toThrow(RangeError)
    await expect(store.saveFlag('q-1', { reason: 'typo', note: 'x'.repeat(1001) })).rejects.toThrow(
      RangeError,
    )
    await expect(store.setFlagResolved('nope', true)).rejects.toThrow(RangeError)
    expect(await store.list('flags')).toEqual([])
  })

  it('deletes, emits changes and round-trips through export and import', async () => {
    const { store } = await makeStore('flags-io')
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    await store.saveFlag('c-1', { reason: 'wrong-answer', note: 'n' })
    await store.saveFlag('p-1', { reason: 'other' })
    const blob = await store.exportAll()
    expect(blob.records.flags.map((f) => f.id)).toEqual(['c-1', 'p-1'])

    await store.deleteFlag('c-1')
    expect((await store.list('flags')).filter((f) => !f.deleted).map((f) => f.id)).toEqual(['p-1'])
    expect(changes.at(-1)).toEqual({ store: 'flags', id: 'c-1' })

    await store.importAll(blob)
    expect((await store.list('flags')).map((f) => f.id)).toEqual(['c-1', 'p-1'])
  })

  it('deletes as a tombstone that survives a merge of an older copy', async () => {
    const { store: a, clock: ca } = await makeStore('tomb-a', 1_000)
    const { store: b } = await makeStore('tomb-b', 1_000)
    await a.saveFlag('q-1', { reason: 'typo', note: 'x' })
    await b.mergeRecords(await a.exportAll())
    const older = await b.exportAll()

    ca.set(5_000)
    await a.deleteFlag('q-1')
    expect(await a.get('flags', 'q-1')).toMatchObject({ deleted: true, updatedAt: 5_000 })

    // B's older copy does not bring it back...
    expect(await a.mergeRecords(older)).toEqual({ applied: 0, skipped: 1 })
    expect((await a.get('flags', 'q-1'))?.deleted).toBe(true)
    // ...and the delete spreads to B.
    await b.mergeRecords(await a.exportAll())
    expect((await b.get('flags', 'q-1'))?.deleted).toBe(true)
  })

  it('re-flagging a deleted item clears the tombstone with a fresh createdAt', async () => {
    const { store, clock } = await makeStore('tomb-reflag', 1_000)
    await store.saveFlag('q-1', { reason: 'typo' })
    clock.set(2_000)
    await store.deleteFlag('q-1')
    await expect(store.setFlagResolved('q-1', true)).rejects.toThrow(RangeError)
    clock.set(3_000)
    const again = await store.saveFlag('q-1', { reason: 'other' })
    expect(again).toMatchObject({ createdAt: 3_000, resolved: false })
    expect(again.deleted).toBeUndefined()
  })

  it('deleting a missing flag does nothing', async () => {
    const { store } = await makeStore('tomb-none')
    await store.deleteFlag('nope')
    expect(await store.list('flags')).toEqual([])
  })

  it('rejects an onlyIfOpen edit of a missing, resolved or deleted flag', async () => {
    const { store } = await makeStore('only-open')
    await expect(store.saveFlag('q-1', { reason: 'typo' }, { onlyIfOpen: true })).rejects.toThrow(
      FlagChangedError,
    )
    await store.saveFlag('q-1', { reason: 'typo' })
    await store.deleteFlag('q-1')
    await expect(store.saveFlag('q-1', { reason: 'typo' }, { onlyIfOpen: true })).rejects.toThrow(
      RangeError,
    )
  })

  it('merges a hand-built v1 export (no flags store) into a v2 store', async () => {
    const v1Blob = {
      format: EXPORT_FORMAT,
      schemaVersion: 1,
      exportedAt: 5_000,
      deviceId: 'old-device',
      records: {
        questionProgress: [
          {
            id: 'q-1',
            updatedAt: 5_000,
            deviceId: 'old-device',
            attempts: [{ at: 4_000, correct: true }],
          },
        ],
        cardProgress: [],
        pbqProgress: [],
        settings: [],
        activity: [],
      },
    }
    const { store } = await makeStore('from-v1', 6_000)
    await store.saveFlag('q-9', { reason: 'typo' })
    expect(await store.mergeRecords(v1Blob)).toEqual({ applied: 1, skipped: 0 })
    expect(await store.list('questionProgress')).toHaveLength(1)
    // Local flags are untouched by an export that has none.
    expect(await store.list('flags')).toHaveLength(1)
    // A v1 backup restores too (replacing flags with none).
    await store.importAll(v1Blob)
    expect(await store.list('flags')).toEqual([])
  })

  it('merges flags from another device, last write winning', async () => {
    const { store: a } = await makeStore('flags-a', 1_000)
    const { store: b, clock: cb } = await makeStore('flags-b', 1_000)
    await a.saveFlag('q-1', { reason: 'typo', note: 'a' })
    cb.set(5_000)
    await b.saveFlag('q-1', { reason: 'unclear', note: 'b' })
    expect(await a.mergeRecords(await b.exportAll())).toEqual({ applied: 1, skipped: 0 })
    expect((await a.get('flags', 'q-1'))?.note).toBe('b')
  })

  it('upgrades a v1 database, keeping its data and adding an empty flags store', async () => {
    const v1Only = migrations.filter((m) => m.version === 1)
    const old = await openProgressStore({ dbName: 'v1db', migrations: v1Only })
    await old.recordQuestionAttempt('q-1', { correct: true })
    old.close()
    const upgraded = await openProgressStore({ dbName: 'v1db' })
    open.push(upgraded)
    expect((await upgraded.getMeta()).schemaVersion).toBe(SCHEMA_VERSION)
    expect(await upgraded.list('flags')).toEqual([])
    expect(await upgraded.list('questionProgress')).toHaveLength(1)
    await upgraded.saveFlag('q-1', { reason: 'typo' })
    expect(await upgraded.list('flags')).toHaveLength(1)
  })
})

describe('reads and favourites', () => {
  it('marks a read done and unread, and stars and unstars it', async () => {
    const { store, clock } = await makeStore('reads', 1_000)
    expect(await store.setReadDone('read-001', true)).toMatchObject({ readAt: 1_000 })
    clock.set(2_000)
    expect(await store.setReadDone('read-001', true, 1_500)).toMatchObject({
      readAt: 1_500,
      updatedAt: 2_000,
    })
    expect(await store.setReadDone('read-001', false)).toMatchObject({ readAt: null })
    expect(await store.setFavourite('read-001', true)).toMatchObject({ favourite: true })
    expect(await store.setFavourite('read-001', false)).toMatchObject({ favourite: false })
    expect(await store.list('favourites')).toHaveLength(1)
  })

  it('validates input', async () => {
    const { store } = await makeStore('reads-bad')
    await expect(store.setReadDone('read-001', 'yes' as never)).rejects.toThrow(TypeError)
    await expect(store.setReadDone('read-001', true, -1)).rejects.toThrow(RangeError)
    await expect(store.setReadDone('', true)).rejects.toThrow(TypeError)
    await expect(store.setFavourite('read-001', 1 as never)).rejects.toThrow(TypeError)
    expect(await store.list('readProgress')).toEqual([])
  })

  it('round-trips through export and import, and emits changes', async () => {
    const { store } = await makeStore('reads-io')
    const changes: StoreChange[] = []
    store.subscribe((c) => changes.push(c))
    await store.setReadDone('read-002', true)
    await store.setFavourite('read-002', true)
    expect(changes).toEqual([
      { store: 'readProgress', id: 'read-002' },
      { store: 'favourites', id: 'read-002' },
    ])
    const blob = await store.exportAll()
    const { store: other } = await makeStore('reads-io-2')
    await other.importAll(blob)
    expect(await other.list('readProgress')).toEqual(blob.records.readProgress)
    expect(await other.list('favourites')).toEqual(blob.records.favourites)
  })

  it('keeps read state and favourite apart when two devices change one each', async () => {
    const { store: a } = await makeStore('reads-a', 1_000)
    const { store: b, clock: cb } = await makeStore('reads-b', 1_000)
    await a.setReadDone('read-001', true)
    cb.set(5_000)
    await b.setFavourite('read-001', true)
    await a.mergeRecords(await b.exportAll())
    await b.mergeRecords(await a.exportAll())
    for (const s of [a, b]) {
      expect((await s.get('readProgress', 'read-001'))?.readAt).toBe(1_000)
      expect((await s.get('favourites', 'read-001'))?.favourite).toBe(true)
    }
  })

  it('upgrades a v2 database, keeping its data and adding empty read stores', async () => {
    const v2Only = migrations.filter((m) => m.version <= 2)
    const old = await openProgressStore({ dbName: 'v2db', migrations: v2Only })
    await old.saveFlag('q-1', { reason: 'typo' })
    old.close()
    const upgraded = await openProgressStore({ dbName: 'v2db' })
    open.push(upgraded)
    expect((await upgraded.getMeta()).schemaVersion).toBe(SCHEMA_VERSION)
    expect(await upgraded.list('flags')).toHaveLength(1)
    expect(await upgraded.list('readProgress')).toEqual([])
    await upgraded.setFavourite('read-001', true)
    expect(await upgraded.list('favourites')).toHaveLength(1)
  })

  it('merges a v2 export, which has no read stores, leaving local reads alone', async () => {
    const { store } = await makeStore('from-v2', 6_000)
    await store.setReadDone('read-001', true)
    const v2Blob = {
      format: EXPORT_FORMAT,
      schemaVersion: 2,
      exportedAt: 0,
      deviceId: 'old',
      records: { questionProgress: [], flags: [] },
    }
    expect(await store.mergeRecords(v2Blob)).toEqual({ applied: 0, skipped: 0 })
    expect(await store.list('readProgress')).toHaveLength(1)
  })
})
