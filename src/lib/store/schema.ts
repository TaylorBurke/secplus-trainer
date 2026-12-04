import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  type StoreNames,
} from 'idb'
import { ProgressStoreBlockedError, ProgressStoreOutdatedError } from './errors'
import type {
  ActivityRecord,
  CardProgress,
  FavouriteRecord,
  FlagRecord,
  Meta,
  PbqProgress,
  QuestionProgress,
  ReadProgress,
  Settings,
} from './types'

/** The meta record as stored: `Meta` plus the device-local sync passphrase. */
export interface StoredMeta extends Meta {
  syncPassphrase?: string
  /** SHA-256 (hex) of a passphrase the server rejected (401); see `markSyncPassphraseRejected`. */
  syncRejectedHash?: string
}

export interface ProgressDbSchema extends DBSchema {
  questionProgress: { key: string; value: QuestionProgress }
  cardProgress: { key: string; value: CardProgress }
  pbqProgress: { key: string; value: PbqProgress }
  settings: { key: string; value: Settings }
  activity: { key: string; value: ActivityRecord }
  flags: { key: string; value: FlagRecord }
  readProgress: { key: string; value: ReadProgress }
  favourites: { key: string; value: FavouriteRecord }
  /** Out-of-line key `META_KEY`; device-local. */
  meta: { key: string; value: StoredMeta }
}

export type ProgressDb = IDBPDatabase<ProgressDbSchema>
export type UpgradeTransaction = IDBPTransaction<
  ProgressDbSchema,
  StoreNames<ProgressDbSchema>[],
  'versionchange'
>

/** Export records before they are checked, keyed by store name. */
export type RawRecords = Record<string, unknown[]>

/**
 * One schema step. To change the schema, append a migration with the next
 * version number; never edit a released one.
 */
export interface Migration {
  version: number
  /**
   * Creates or alters object stores and rewrites stored data. Runs inside the
   * `versionchange` transaction, so it may only await IndexedDB requests.
   */
  upgrade(db: ProgressDb, tx: UpgradeTransaction): void | Promise<void>
  /** Rewrites records in an export blob made by the previous version, if their shape changed. */
  upgradeExport?(records: RawRecords): RawRecords
}

export const META_KEY = 'meta'
export const DEFAULT_DB_NAME = 'secplus-trainer'

export const migrations: readonly Migration[] = [
  {
    version: 1,
    upgrade(db) {
      db.createObjectStore('questionProgress', { keyPath: 'id' })
      db.createObjectStore('cardProgress', { keyPath: 'id' })
      db.createObjectStore('pbqProgress', { keyPath: 'id' })
      db.createObjectStore('settings', { keyPath: 'id' })
      db.createObjectStore('activity', { keyPath: 'id' })
      db.createObjectStore('meta')
    },
  },
  {
    // Flags ("this item needs fixing"). Older exports have no flags; a
    // missing store is read as empty, so there is nothing to rewrite.
    version: 2,
    upgrade(db) {
      db.createObjectStore('flags', { keyPath: 'id' })
    },
  },
  {
    // Case-study reads (#116): finished state and favourites. Older exports
    // have neither; missing stores read as empty, so nothing to rewrite.
    version: 3,
    upgrade(db) {
      db.createObjectStore('readProgress', { keyPath: 'id' })
      db.createObjectStore('favourites', { keyPath: 'id' })
    },
  },
]

export const SCHEMA_VERSION = latestVersion(migrations)

export function latestVersion(list: readonly Migration[]): number {
  return list.reduce((v, m) => Math.max(v, m.version), 0)
}

/** Applies export upgrades for every step after `fromVersion`. */
export function upgradeExportRecords(
  records: RawRecords,
  fromVersion: number,
  list: readonly Migration[] = migrations,
): RawRecords {
  return [...list]
    .sort((a, b) => a.version - b.version)
    .filter((m) => m.version > fromVersion)
    .reduce((acc, m) => (m.upgradeExport ? m.upgradeExport(acc) : acc), records)
}

/**
 * Opens (creating or upgrading as needed) the progress database. Runs every
 * migration newer than the stored version in order, then makes sure `meta`
 * exists with a device ID and the current schema version.
 */
export interface OpenDbOptions {
  /** Called after the connection closes itself so another tab can upgrade the schema. */
  onVersionChange?: () => void
  /**
   * Called when the upgrade has to wait for other tabs to close their
   * connection. Often transient: the open carries on once they let go.
   */
  onBlocked?: () => void
  /** How long to wait for blocking tabs before failing (default 10 s). */
  blockedTimeoutMs?: number
}

export const DEFAULT_BLOCKED_TIMEOUT_MS = 10_000

export function openProgressDb(
  name: string = DEFAULT_DB_NAME,
  list: readonly Migration[] = migrations,
  options: OpenDbOptions = {},
): Promise<ProgressDb> {
  const { onVersionChange, onBlocked } = options
  const steps = [...list].sort((a, b) => a.version - b.version)
  const version = latestVersion(steps)
  let failure: unknown
  let timer: ReturnType<typeof setTimeout> | undefined
  let gaveUp = false
  let rejectBlocked: ((err: Error) => void) | undefined
  const blocked = new Promise<never>((_, reject) => {
    rejectBlocked = reject
  })

  const opening = openDB<ProgressDbSchema>(name, version, {
    blocked() {
      // Another tab still holds the old schema open. It may close in a
      // moment, so keep waiting; only give up after the timeout.
      onBlocked?.()
      timer ??= setTimeout(() => {
        gaveUp = true
        rejectBlocked?.(new ProgressStoreBlockedError())
      }, options.blockedTimeoutMs ?? DEFAULT_BLOCKED_TIMEOUT_MS)
    },
    async upgrade(db, oldVersion, _newVersion, tx) {
      // idb doesn't await this callback, so a failure after an await would
      // otherwise let the half-done upgrade commit. Abort it instead: the
      // open then rejects and the database stays at its old version.
      try {
        for (const m of steps) {
          if (m.version > oldVersion) await m.upgrade(db, tx)
        }
        const metaStore = tx.objectStore('meta')
        const meta = await metaStore.get(META_KEY)
        // Spread the old record first so fields such as the sync passphrase survive upgrades.
        await metaStore.put(
          {
            ...meta,
            deviceId: meta?.deviceId ?? crypto.randomUUID(),
            lastSyncAt: meta?.lastSyncAt ?? null,
            schemaVersion: version,
          },
          META_KEY,
        )
      } catch (err) {
        failure = err
        tx.done.catch(() => {}) // the open below reports the failure
        try {
          tx.abort()
        } catch {
          // Already finished: the migration awaited something other than IndexedDB.
        }
      }
    },
  }).then(
    (db) => {
      clearTimeout(timer)
      if (failure !== undefined || gaveUp) {
        // Either the upgrade committed before it failed (don't hand out a
        // half-migrated database), or the caller already got a "blocked"
        // error and nobody will use this connection. Closing it is safe: the
        // upgrade has committed, so the next open finds the new schema.
        db.close()
        throw failure ?? new ProgressStoreBlockedError()
      }
      // Another tab wants a newer schema: step aside so its upgrade can run.
      db.addEventListener('versionchange', () => {
        db.close()
        onVersionChange?.()
      })
      return db
    },
    (err: unknown) => {
      clearTimeout(timer)
      if (failure !== undefined) throw failure
      if ((err as { name?: unknown } | null)?.name === 'VersionError')
        throw new ProgressStoreOutdatedError()
      throw err
    },
  )
  // Whichever loses the race has nobody listening.
  opening.catch(() => {})
  blocked.catch(() => {})
  return Promise.race([opening, blocked])
}
