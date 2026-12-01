/**
 * One sync round: pull, merge into the local store, push the merged result.
 *
 * The server's version check is best-effort (KV is eventually consistent), so
 * the local store is always the source of truth: every pull is merged per
 * item, and the push sends everything this device has. A write the server lost
 * to a stale read comes back on this device's next sync.
 */
import {
  parseProgressExport,
  ProgressImportError,
  ProgressNewerVersionError,
  SYNCED_STORES,
  type ProgressExport,
  type ProgressRecords,
  type ProgressStore,
} from '../store'
import type { SyncApi } from './api'
import { SyncError } from './errors'

export type SyncStore = Pick<ProgressStore, 'exportAll' | 'mergeRecords' | 'setLastSyncAt'>

export interface RunSyncOptions {
  store: SyncStore
  api: SyncApi
  passphrase: string
  /** Pull-merge-push rounds before giving up on repeated 412s (default 4). */
  maxAttempts?: number
  /** Waits before retrying after a 412; `attempt` starts at 1. Injectable for tests. */
  backoff?: (attempt: number) => Promise<void>
  /** Clock, epoch ms. */
  now?: () => number
  /**
   * Cancels the sync: in-flight requests are aborted, and once it fires no
   * PUT is sent and `lastSyncAt` is not written. Rejects with reason `aborted`.
   */
  signal?: AbortSignal
}

export interface SyncResult {
  /** When the sync finished (also saved as meta `lastSyncAt`). */
  at: number
  /** Remote records that changed the local store, summed over all rounds. */
  applied: number
  /** False when the server copy already matched, so nothing was uploaded. */
  pushed: boolean
  /** Pull-merge-push rounds used (more than 1 after a 412). */
  attempts: number
}

export const DEFAULT_MAX_ATTEMPTS = 4

const defaultBackoff = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 250 * attempt + Math.random() * 250))

/** Throws `SyncError`; anything the store throws is reported as reason `store`. */
export async function runSync(options: RunSyncOptions): Promise<SyncResult> {
  const { store, api, passphrase } = options
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
  const backoff = options.backoff ?? defaultBackoff
  const now = options.now ?? Date.now
  const { signal } = options
  const checkAborted = () => {
    if (signal?.aborted) throw new SyncError('aborted')
  }
  let applied = 0

  for (let attempt = 1; ; attempt++) {
    const remote = await api.pull(passphrase, signal)
    checkAborted()

    let remoteRecords: ProgressRecords | null = null
    if (remote.data !== null) {
      try {
        remoteRecords = parseProgressExport(remote.data, { now: now() }).records
      } catch (err) {
        // Never upload over a copy this app can't read: it may be from a newer version.
        if (err instanceof ProgressNewerVersionError)
          throw new SyncError('app-outdated', { cause: err })
        if (err instanceof ProgressImportError)
          throw new SyncError('remote-invalid', { cause: err })
        throw err
      }
      applied += (await storeCall(() => store.mergeRecords(remote.data))).applied
    }

    const local = await storeCall(() => store.exportAll())
    // Compare both sides as the parser normalises them (known fields only, attempts sorted
    // and capped), so a difference the parser would erase can't force an upload every time.
    const localRecords = normalised(local, now())
    const upToDate =
      remoteRecords === null ? isEmpty(localRecords) : sameRecords(localRecords, remoteRecords)
    if (upToDate) return finish(false, attempt)

    checkAborted()
    const result = await api.push(passphrase, JSON.stringify(local), remote.version, signal)
    if (result.status === 'ok') return finish(true, attempt)
    if (attempt >= maxAttempts) throw new SyncError('conflict', { status: 412 })
    await backoff(attempt)
    checkAborted()
  }

  async function finish(pushed: boolean, attempts: number): Promise<SyncResult> {
    checkAborted()
    const at = now()
    await storeCall(() => store.setLastSyncAt(at))
    return { at, applied, pushed, attempts }
  }
}

async function storeCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    throw err instanceof SyncError ? err : new SyncError('store', { cause: err })
  }
}

/** `blob`'s records as `parseProgressExport` would return them; the raw records if it can't parse. */
function normalised(blob: ProgressExport, now: number): ProgressRecords {
  try {
    return parseProgressExport(blob, { now }).records
  } catch {
    return blob.records
  }
}

function isEmpty(records: ProgressRecords): boolean {
  return SYNCED_STORES.every((s) => records[s].length === 0)
}

/**
 * True if two record sets hold the same content, ignoring object key order and
 * record order. Versions alone can't tell: attempt and activity merges keep a
 * version while adding content.
 */
export function sameRecords(a: ProgressRecords, b: ProgressRecords): boolean {
  return SYNCED_STORES.every((s) => canonical(sortById(a[s])) === canonical(sortById(b[s])))
}

function sortById(list: readonly { id: string }[]): { id: string }[] {
  return [...list].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
}

/** JSON with object keys sorted at every level. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}
