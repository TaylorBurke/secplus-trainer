import { mergeRecord } from './merge'
import {
  DEFAULT_DB_NAME,
  META_KEY,
  migrations as defaultMigrations,
  openProgressDb,
  type Migration,
  type ProgressDb,
} from './schema'
import {
  EXPORT_FORMAT,
  PBQ_ATTEMPT_CAP,
  QUESTION_ATTEMPT_CAP,
  SETTINGS_ID,
  SYNCED_STORES,
  type ActivityCounts,
  type ActivityKind,
  type ActivityRecord,
  type CardProgress,
  type JsonValue,
  type Meta,
  type PbqProgress,
  type ProgressExport,
  type ProgressRecords,
  type QuestionProgress,
  type Settings,
  type SettingsFields,
  type StoreChange,
  type SyncedRecordMap,
  type SyncedStoreName,
} from './types'
import { ProgressStoreClosedError } from './errors'
import { localDateKey } from '../localDate'
import {
  isActivityKind,
  isCount,
  isJsonValue,
  isScore,
  isTimestamp,
  MAX_ID_LENGTH,
  parseProgressExport,
  settingsFields,
} from './validate'

export interface ProgressStoreOptions {
  /** IndexedDB database name; tests pass a unique one. */
  dbName?: string
  /** Clock, epoch ms. Defaults to `Date.now`. */
  now?: () => number
  /** Schema steps; tests pass extra ones to exercise upgrades. */
  migrations?: readonly Migration[]
  /** Called once when the store closes, by `close()` or because another tab upgraded the schema. */
  onClosed?: () => void
  /** Called when opening has to wait for other tabs to close (see `openProgressDb`). */
  onBlocked?: () => void
  /** How long to wait for blocking tabs before failing with `ProgressStoreBlockedError`. */
  blockedTimeoutMs?: number
}

export interface MergeResult {
  /** Remote records that changed the local copy (newer, or activity with new counts). */
  applied: number
  /** Remote records that left the local copy as it was. */
  skipped: number
}

export interface ProgressStore {
  /** This device's ID, stamped on every local write. */
  readonly deviceId: string

  /** One record by ID, or undefined. */
  get<K extends SyncedStoreName>(store: K, id: string): Promise<SyncedRecordMap[K] | undefined>
  /** Every record in a store, ordered by ID. */
  list<K extends SyncedStoreName>(store: K): Promise<SyncedRecordMap[K][]>

  /** Appends an answer to a question's history, keeping the last `QUESTION_ATTEMPT_CAP`. */
  recordQuestionAttempt(
    id: string,
    attempt: { correct: boolean; at?: number },
  ): Promise<QuestionProgress>
  /**
   * Records one submitted quiz answer atomically: in a single transaction,
   * appends the attempt to the question's history (keeping the last
   * `QUESTION_ATTEMPT_CAP`) and adds one `questions` activity for the local
   * date of `at` (default now). A failure writes neither.
   */
  answerQuestion(id: string, attempt: { correct: boolean; at?: number }): Promise<QuestionProgress>
  /** Replaces a card's scheduler state. `fsrs` must be plain JSON. */
  saveCardProgress(id: string, fsrs: JsonValue): Promise<CardProgress>
  /**
   * Records one card review atomically: in a single transaction, reads the
   * card's scheduler state, replaces it with `build(previous)` and adds one
   * `cards` activity for the local date of `at` (default now). `build` must be
   * synchronous; if it throws (or returns non-JSON), nothing is written and the
   * error is passed on. Reviews of the same card run one after another, even
   * across tabs, and each `build` sees the state the previous one wrote.
   */
  reviewCardProgress(
    id: string,
    build: (previous: JsonValue | undefined) => JsonValue,
    at?: number,
  ): Promise<CardProgress>
  /** Appends a PBQ result to its history, keeping the last `PBQ_ATTEMPT_CAP`. */
  recordPbqAttempt(
    id: string,
    attempt: { earned: number; possible: number; at?: number },
  ): Promise<PbqProgress>
  /**
   * Records one submitted PBQ result atomically: in a single transaction,
   * appends the attempt to the PBQ's history (keeping the last
   * `PBQ_ATTEMPT_CAP`) and adds one `pbqs` activity for the local date of
   * `at` (default now). A failure writes neither. Idempotent per result: if
   * the history already holds an attempt with the same `at`, `earned` and
   * `possible` (a retry of a write that did commit), nothing is written and
   * the stored record is returned, so retry with the original `at`.
   */
  submitPbqAttempt(
    id: string,
    attempt: { earned: number; possible: number; at?: number },
  ): Promise<PbqProgress>
  /** The settings record, or undefined if nothing has been saved yet. */
  getSettings(): Promise<Settings | undefined>
  /** Merges `patch` into settings; a key set to `undefined` is removed. */
  updateSettings(patch: Partial<SettingsFields>): Promise<Settings>
  /** Adds `count` to this device's tally of `kind` for the local date of `at` (default now). */
  recordActivity(kind: ActivityKind, count?: number, at?: number): Promise<ActivityRecord>

  getMeta(): Promise<Meta>
  setLastSyncAt(at: number): Promise<void>

  /** Every synced record as one JSON-safe blob (meta excluded). */
  exportAll(): Promise<ProgressExport>
  /** Replaces all synced records with the blob's (backup restore). Meta is kept. */
  importAll(blob: unknown): Promise<void>
  /**
   * Merges a remote blob item by item: `activity` takes the per-device union,
   * every other store keeps whichever version is newer (last write wins).
   */
  mergeRecords(remote: unknown): Promise<MergeResult>

  /**
   * Called after every write, import and merge, and once more when the store
   * closes (check `closed`). Returns an unsubscribe function.
   */
  subscribe(listener: (change: StoreChange) => void): () => void
  /** True once closed; every call then rejects with `ProgressStoreClosedError`. */
  readonly closed: boolean
  close(): void
}

export { localDateKey }

const emptyCounts = (): ActivityCounts => ({ questions: 0, cards: 0, pbqs: 0 })

/** A day's counts summed across devices. */
export function activityTotals(
  record: Pick<ActivityRecord, 'byDevice'> | undefined,
): ActivityCounts {
  const total = emptyCounts()
  for (const c of Object.values(record?.byDevice ?? {})) {
    total.questions += c.questions
    total.cards += c.cards
    total.pbqs += c.pbqs
  }
  return total
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function appendCapped<T extends { at: number }>(list: readonly T[], item: T, cap: number): T[] {
  return [...list, item].sort((a, b) => a.at - b.at).slice(-cap)
}

// Local writes are checked with the same rules as imports, so anything this
// device stores can be exported and imported again.

function requireId(id: string): void {
  if (typeof id !== 'string' || id === '' || id.length > MAX_ID_LENGTH) {
    throw new TypeError(`Record ID must be a non-empty string of at most ${MAX_ID_LENGTH} chars`)
  }
}

function requireTimestamp(name: string, value: number): void {
  if (!isTimestamp(value)) throw new RangeError(`${name} must be epoch ms (a non-negative integer)`)
}

/** Opens a progress store backed by IndexedDB. */
export async function openProgressStore(
  options: ProgressStoreOptions = {},
): Promise<ProgressStore> {
  const now = options.now ?? Date.now
  const migrationList = options.migrations ?? defaultMigrations
  const listeners = new Set<(change: StoreChange) => void>()
  let closed = false

  const emit = (change: StoreChange) => {
    for (const l of listeners) l(change)
  }

  const markClosed = () => {
    if (closed) return
    closed = true
    try {
      // First, so getProgressStore() hands out a fresh store to anyone who asks…
      options.onClosed?.()
    } finally {
      // …then one last change so subscribers notice `closed` and move on.
      try {
        emit({ store: 'meta' })
      } finally {
        listeners.clear()
      }
    }
  }

  const db: ProgressDb = await openProgressDb(options.dbName ?? DEFAULT_DB_NAME, migrationList, {
    onVersionChange: markClosed,
    onBlocked: options.onBlocked,
    blockedTimeoutMs: options.blockedTimeoutMs,
  })
  const meta = await db.get('meta', META_KEY)
  if (!meta) {
    db.close()
    throw new Error('Progress store meta record is missing')
  }
  const deviceId = meta.deviceId

  const assertOpen = () => {
    if (closed) throw new ProgressStoreClosedError()
  }
  const parse = (blob: unknown) =>
    parseProgressExport(blob, { migrations: migrationList, now: now() })

  /**
   * Stamps a new version. `updatedAt` always moves past the previous version,
   * even if the clock is behind it, so a local edit beats the copy it replaced.
   */
  const stamp = (prev: { updatedAt: number } | undefined) => ({
    updatedAt: Math.max(now(), prev ? prev.updatedAt + 1 : 0),
    deviceId,
  })

  /** Read-modify-write of one record in a single transaction. */
  async function update<K extends SyncedStoreName>(
    store: K,
    id: string,
    build: (prev: SyncedRecordMap[K] | undefined) => SyncedRecordMap[K],
  ): Promise<SyncedRecordMap[K]> {
    requireId(id)
    assertOpen()
    const tx = db.transaction(store, 'readwrite')
    const prev = (await tx.store.get(id)) as SyncedRecordMap[K] | undefined
    const next = build(prev)
    await tx.store.put(next as never)
    await tx.done
    emit({ store, id })
    return next
  }

  /** `prev` with `count` added to this device's tally of `kind`. */
  const addActivity = (
    prev: ActivityRecord | undefined,
    date: string,
    kind: ActivityKind,
    count: number,
  ): ActivityRecord => {
    const byDevice: Record<string, ActivityCounts> = Object.create(null)
    Object.assign(byDevice, prev?.byDevice)
    const mine = { ...(byDevice[deviceId] ?? emptyCounts()) }
    mine[kind] += count
    byDevice[deviceId] = mine
    return { id: date, byDevice, ...stamp(prev) }
  }

  /**
   * Read-modify-write of one progress record plus one `kind` activity for the
   * local date of `at`, in a single transaction: a failure (including `build`
   * throwing) writes neither. `build` must be synchronous, so the transaction
   * stays open from the read to the writes. If `build` returns `prev` itself,
   * nothing is written (no activity either) and `prev` is returned.
   */
  async function updateWithActivity<K extends 'questionProgress' | 'cardProgress' | 'pbqProgress'>(
    store: K,
    id: string,
    kind: ActivityKind,
    at: number,
    build: (prev: SyncedRecordMap[K] | undefined) => SyncedRecordMap[K],
  ): Promise<SyncedRecordMap[K]> {
    assertOpen()
    const date = localDateKey(at)
    const tx = db.transaction([store, 'activity'], 'readwrite')
    const records = tx.objectStore(store)
    const days = tx.objectStore('activity')
    let record: SyncedRecordMap[K]
    let unchanged: boolean
    try {
      // Only IndexedDB requests are awaited, so the transaction stays open.
      const prev = (await records.get(id)) as SyncedRecordMap[K] | undefined
      record = build(prev)
      unchanged = prev !== undefined && record === prev
      if (!unchanged) {
        const day = addActivity(await days.get(date), date, kind, 1)
        await records.put(record as never)
        await days.put(day)
      }
    } catch (err) {
      tx.done.catch(() => {}) // the error below is what the caller sees
      try {
        tx.abort()
      } catch {
        // Already finished; nothing was written.
      }
      throw err
    }
    await tx.done
    if (unchanged) return record
    emit({ store, id })
    emit({ store: 'activity', id: date })
    return record
  }

  return {
    deviceId,

    get closed() {
      return closed
    },

    async get(store, id) {
      assertOpen()
      return db.get(store, id) as never
    },

    async list(store) {
      assertOpen()
      const all = (await db.getAll(store)) as SyncedRecordMap[typeof store][]
      return all.sort(byId)
    },

    async recordQuestionAttempt(id, { correct, at = now() }) {
      if (typeof correct !== 'boolean') throw new TypeError('correct must be a boolean')
      requireTimestamp('at', at)
      return update('questionProgress', id, (prev) => ({
        id,
        attempts: appendCapped(prev?.attempts ?? [], { at, correct }, QUESTION_ATTEMPT_CAP),
        ...stamp(prev),
      }))
    },

    async answerQuestion(id, { correct, at = now() }) {
      requireId(id)
      if (typeof correct !== 'boolean') throw new TypeError('correct must be a boolean')
      requireTimestamp('at', at)
      return updateWithActivity('questionProgress', id, 'questions', at, (prev) => ({
        id,
        attempts: appendCapped(prev?.attempts ?? [], { at, correct }, QUESTION_ATTEMPT_CAP),
        ...stamp(prev),
      }))
    },

    async saveCardProgress(id, fsrs) {
      if (!isJsonValue(fsrs)) {
        throw new TypeError('Card scheduler state must be plain JSON (no Date, undefined, NaN)')
      }
      // Deep copy, so later changes to the caller's object don't leak in.
      const plain = JSON.parse(JSON.stringify(fsrs)) as JsonValue
      return update('cardProgress', id, (prev) => ({ id, fsrs: plain, ...stamp(prev) }))
    },

    async reviewCardProgress(id, build, at = now()) {
      requireId(id)
      requireTimestamp('at', at)
      return updateWithActivity('cardProgress', id, 'cards', at, (prev) => {
        const fsrs = build(prev?.fsrs)
        if (!isJsonValue(fsrs)) {
          throw new TypeError('Card scheduler state must be plain JSON (no Date, undefined, NaN)')
        }
        return { id, fsrs: JSON.parse(JSON.stringify(fsrs)) as JsonValue, ...stamp(prev) }
      })
    },

    async recordPbqAttempt(id, { earned, possible, at = now() }) {
      requireTimestamp('at', at)
      if (!isScore(earned, possible)) {
        throw new RangeError('PBQ score needs possible > 0 and 0 <= earned <= possible')
      }
      return update('pbqProgress', id, (prev) => ({
        id,
        attempts: appendCapped(prev?.attempts ?? [], { at, earned, possible }, PBQ_ATTEMPT_CAP),
        ...stamp(prev),
      }))
    },

    async submitPbqAttempt(id, { earned, possible, at = now() }) {
      requireId(id)
      requireTimestamp('at', at)
      if (!isScore(earned, possible)) {
        throw new RangeError('PBQ score needs possible > 0 and 0 <= earned <= possible')
      }
      return updateWithActivity('pbqProgress', id, 'pbqs', at, (prev) => {
        // A retry of a write that did commit: the same result is already stored.
        const done = prev?.attempts.some(
          (a) => a.at === at && a.earned === earned && a.possible === possible,
        )
        if (prev && done) return prev
        return {
          id,
          attempts: appendCapped(prev?.attempts ?? [], { at, earned, possible }, PBQ_ATTEMPT_CAP),
          ...stamp(prev),
        }
      })
    },

    async getSettings() {
      assertOpen()
      return db.get('settings', SETTINGS_ID)
    },

    async updateSettings(patch) {
      const set: Record<string, unknown> = {}
      const unset: string[] = []
      for (const [key, value] of Object.entries(patch)) {
        if (!Object.hasOwn(settingsFields, key)) throw new TypeError(`Unknown setting: ${key}`)
        if (value === undefined) {
          unset.push(key)
          continue
        }
        const clean = settingsFields[key as keyof SettingsFields](value)
        if (clean === undefined) throw new RangeError(`Invalid value for setting ${key}`)
        set[key] = clean
      }
      return update('settings', SETTINGS_ID, (prev) => {
        const next = { ...prev, ...set, id: SETTINGS_ID, ...stamp(prev) } as Record<string, unknown>
        for (const key of unset) delete next[key]
        return next as unknown as Settings
      })
    },

    async recordActivity(kind, count = 1, at = now()) {
      if (!isActivityKind(kind)) throw new RangeError(`Unknown activity kind: ${String(kind)}`)
      if (!isCount(count)) throw new RangeError('count must be a non-negative integer')
      requireTimestamp('at', at)
      const date = localDateKey(at)
      return update('activity', date, (prev) => addActivity(prev, date, kind, count))
    },

    async getMeta() {
      assertOpen()
      const m = await db.get('meta', META_KEY)
      if (!m) throw new Error('Progress store meta record is missing')
      return m
    },

    async setLastSyncAt(at) {
      requireTimestamp('at', at)
      assertOpen()
      const tx = db.transaction('meta', 'readwrite')
      const m = await tx.store.get(META_KEY)
      if (m) await tx.store.put({ ...m, lastSyncAt: at }, META_KEY)
      await tx.done
      emit({ store: 'meta' })
    },

    async exportAll() {
      assertOpen()
      const tx = db.transaction(SYNCED_STORES as SyncedStoreName[], 'readonly')
      const records = {} as Record<SyncedStoreName, unknown[]>
      for (const store of SYNCED_STORES) {
        records[store] = ((await tx.objectStore(store).getAll()) as { id: string }[]).sort(byId)
      }
      await tx.done
      return {
        format: EXPORT_FORMAT,
        schemaVersion: meta.schemaVersion,
        exportedAt: now(),
        deviceId,
        records: records as ProgressRecords,
      }
    },

    async importAll(blob) {
      const { records } = parse(blob)
      assertOpen()
      const tx = db.transaction(SYNCED_STORES as SyncedStoreName[], 'readwrite')
      for (const store of SYNCED_STORES) {
        const os = tx.objectStore(store)
        await os.clear()
        for (const r of records[store]) await os.put(r as never)
      }
      await tx.done
      for (const store of SYNCED_STORES) emit({ store })
    },

    async mergeRecords(remote) {
      const { records } = parse(remote)
      assertOpen()
      const tx = db.transaction(SYNCED_STORES as SyncedStoreName[], 'readwrite')
      const result: MergeResult = { applied: 0, skipped: 0 }
      const touched = new Set<SyncedStoreName>()
      for (const store of SYNCED_STORES) {
        const os = tx.objectStore(store)
        for (const r of records[store]) {
          const local = (await os.get(r.id)) as typeof r | undefined
          const next = mergeRecord(store, local, r)
          if (next) {
            await os.put(next as never)
            result.applied++
            touched.add(store)
          } else {
            result.skipped++
          }
        }
      }
      await tx.done
      for (const store of touched) emit({ store })
      return result
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    close() {
      db.close()
      markClosed()
    },
  }
}

let shared: Promise<ProgressStore> | undefined

/**
 * The app-wide store on the default database, opened on first use. A failed
 * open is not cached, and once the store closes (for example because another
 * tab upgraded the schema) the next call opens a fresh one.
 */
export function getProgressStore(): Promise<ProgressStore> {
  if (!shared) {
    const opening: Promise<ProgressStore> = openProgressStore({
      onClosed: () => {
        if (shared === opening) shared = undefined
      },
      onBlocked: () => setBlocked(true),
    }).then(
      (store) => {
        setBlocked(false)
        return store
      },
      (err: unknown) => {
        setBlocked(false)
        if (shared === opening) shared = undefined
        throw err
      },
    )
    shared = opening
  }
  return shared
}

let blockedNow = false
const blockedListeners = new Set<(blocked: boolean) => void>()

function setBlocked(value: boolean) {
  if (blockedNow === value) return
  blockedNow = value
  for (const l of blockedListeners) l(value)
}

/**
 * Tells `listener` whether opening the shared store is waiting for other tabs
 * to close (true) or not (false). It is called at once with the current state,
 * then on every change. Returns an unsubscribe function.
 */
export function onProgressStoreBlocked(listener: (blocked: boolean) => void): () => void {
  blockedListeners.add(listener)
  listener(blockedNow)
  return () => {
    blockedListeners.delete(listener)
  }
}
