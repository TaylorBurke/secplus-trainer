import { isNewer } from './merge'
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
import { parseProgressExport } from './validate'

export interface ProgressStoreOptions {
  /** IndexedDB database name; tests pass a unique one. */
  dbName?: string
  /** Clock, epoch ms. Defaults to `Date.now`. */
  now?: () => number
  /** Schema steps; tests pass extra ones to exercise upgrades. */
  migrations?: readonly Migration[]
}

export interface MergeResult {
  /** Remote records written because they were newer than the local copy. */
  applied: number
  /** Remote records ignored because the local copy was the same or newer. */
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
  /** Replaces a card's scheduler state. `fsrs` must be plain JSON. */
  saveCardProgress(id: string, fsrs: JsonValue): Promise<CardProgress>
  /** Appends a PBQ result to its history, keeping the last `PBQ_ATTEMPT_CAP`. */
  recordPbqAttempt(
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
  /** Writes each remote record only if it is newer than the local copy (per-item last write wins). */
  mergeRecords(remote: unknown): Promise<MergeResult>

  /** Called after every write, import and merge. Returns an unsubscribe function. */
  subscribe(listener: (change: StoreChange) => void): () => void
  close(): void
}

/** Local `YYYY-MM-DD` for an epoch-ms timestamp (the key of `activity` records). */
export function localDateKey(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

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

function requireId(id: string): void {
  if (typeof id !== 'string' || id === '')
    throw new TypeError('Record ID must be a non-empty string')
}

/** Opens a progress store backed by IndexedDB. */
export async function openProgressStore(
  options: ProgressStoreOptions = {},
): Promise<ProgressStore> {
  const now = options.now ?? Date.now
  const db: ProgressDb = await openProgressDb(
    options.dbName ?? DEFAULT_DB_NAME,
    options.migrations ?? defaultMigrations,
  )
  const meta = await db.get('meta', META_KEY)
  if (!meta) throw new Error('Progress store meta record is missing')
  const deviceId = meta.deviceId
  const listeners = new Set<(change: StoreChange) => void>()

  const emit = (change: StoreChange) => {
    for (const l of listeners) l(change)
  }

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
    const tx = db.transaction(store, 'readwrite')
    const prev = (await tx.store.get(id)) as SyncedRecordMap[K] | undefined
    const next = build(prev)
    await tx.store.put(next as never)
    await tx.done
    emit({ store, id })
    return next
  }

  return {
    deviceId,

    async get(store, id) {
      return db.get(store, id) as never
    },

    async list(store) {
      const all = (await db.getAll(store)) as SyncedRecordMap[typeof store][]
      return all.sort(byId)
    },

    async recordQuestionAttempt(id, { correct, at = now() }) {
      if (typeof correct !== 'boolean') throw new TypeError('correct must be a boolean')
      return update('questionProgress', id, (prev) => ({
        id,
        attempts: appendCapped(prev?.attempts ?? [], { at, correct }, QUESTION_ATTEMPT_CAP),
        ...stamp(prev),
      }))
    },

    async saveCardProgress(id, fsrs) {
      // Deep copy through JSON, so what is stored is exactly what export/import carries.
      const plain = JSON.parse(JSON.stringify(fsrs)) as JsonValue
      return update('cardProgress', id, (prev) => ({ id, fsrs: plain, ...stamp(prev) }))
    },

    async recordPbqAttempt(id, { earned, possible, at = now() }) {
      if (!(possible > 0) || !(earned >= 0) || earned > possible) {
        throw new RangeError('PBQ score needs possible > 0 and 0 <= earned <= possible')
      }
      return update('pbqProgress', id, (prev) => ({
        id,
        attempts: appendCapped(prev?.attempts ?? [], { at, earned, possible }, PBQ_ATTEMPT_CAP),
        ...stamp(prev),
      }))
    },

    async getSettings() {
      return db.get('settings', SETTINGS_ID)
    },

    async updateSettings(patch) {
      return update('settings', SETTINGS_ID, (prev) => {
        const next: Settings = { ...prev, ...patch, id: SETTINGS_ID, ...stamp(prev) }
        const fields = next as unknown as Record<string, unknown>
        for (const key of Object.keys(fields)) {
          if (fields[key] === undefined) delete fields[key]
        }
        return next
      })
    },

    async recordActivity(kind, count = 1, at = now()) {
      if (!Number.isFinite(count)) throw new RangeError('count must be a finite number')
      const date = localDateKey(at)
      return update('activity', date, (prev): ActivityRecord => {
        const mine = { ...(prev?.byDevice[deviceId] ?? emptyCounts()) }
        mine[kind] += count
        return { id: date, byDevice: { ...prev?.byDevice, [deviceId]: mine }, ...stamp(prev) }
      })
    },

    async getMeta() {
      const m = await db.get('meta', META_KEY)
      if (!m) throw new Error('Progress store meta record is missing')
      return m
    },

    async setLastSyncAt(at) {
      const tx = db.transaction('meta', 'readwrite')
      const m = await tx.store.get(META_KEY)
      if (m) await tx.store.put({ ...m, lastSyncAt: at }, META_KEY)
      await tx.done
      emit({ store: 'meta' })
    },

    async exportAll() {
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
      const { records } = parseProgressExport(blob, options.migrations ?? defaultMigrations)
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
      const { records } = parseProgressExport(remote, options.migrations ?? defaultMigrations)
      const tx = db.transaction(SYNCED_STORES as SyncedStoreName[], 'readwrite')
      const result: MergeResult = { applied: 0, skipped: 0 }
      const touched = new Set<SyncedStoreName>()
      for (const store of SYNCED_STORES) {
        const os = tx.objectStore(store)
        for (const r of records[store]) {
          const local = await os.get(r.id)
          if (isNewer(r, local)) {
            await os.put(r as never)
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
      listeners.clear()
      db.close()
    },
  }
}

let shared: Promise<ProgressStore> | undefined

/** The app-wide store on the default database, opened once on first use. */
export function getProgressStore(): Promise<ProgressStore> {
  shared ??= openProgressStore().catch((err: unknown) => {
    shared = undefined
    throw err
  })
  return shared
}
