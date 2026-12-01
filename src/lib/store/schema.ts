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
  Meta,
  PbqProgress,
  QuestionProgress,
  Settings,
} from './types'

export interface ProgressDbSchema extends DBSchema {
  questionProgress: { key: string; value: QuestionProgress }
  cardProgress: { key: string; value: CardProgress }
  pbqProgress: { key: string; value: PbqProgress }
  settings: { key: string; value: Settings }
  activity: { key: string; value: ActivityRecord }
  /** Out-of-line key `META_KEY`; device-local. */
  meta: { key: string; value: Meta }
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
export function openProgressDb(
  name: string = DEFAULT_DB_NAME,
  list: readonly Migration[] = migrations,
  /** Called after the connection closes itself so another tab can upgrade the schema. */
  onVersionChange?: () => void,
): Promise<ProgressDb> {
  const steps = [...list].sort((a, b) => a.version - b.version)
  const version = latestVersion(steps)
  let failure: unknown
  let rejectBlocked: ((err: Error) => void) | undefined
  let gaveUp = false
  const blocked = new Promise<never>((_, reject) => {
    rejectBlocked = reject
  })

  const opening = openDB<ProgressDbSchema>(name, version, {
    blocked() {
      // An older tab holds the database open and isn't letting go; without
      // this the open would hang until that tab closes.
      gaveUp = true
      rejectBlocked?.(new ProgressStoreBlockedError())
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
        await metaStore.put(
          {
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
      if (failure !== undefined || gaveUp) {
        // Either the upgrade committed before it failed (don't hand out a
        // half-migrated database), or the caller already got a "blocked" error.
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
