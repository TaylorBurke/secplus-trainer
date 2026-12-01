/**
 * Runs syncs for the app: debounces triggers, never runs two at once, and
 * keeps a status for the UI. No DOM here: the browser wiring (online and
 * focus events, `navigator.onLine`) is injected by `src/sync`.
 */
import { isSyncPassphrase, type ProgressStore } from '../store'
import { createSyncApi, type SyncApi } from './api'
import { SyncError, type SyncErrorReason } from './errors'
import { runSync, type SyncResult } from './run'

export type SyncStatus =
  /** No passphrase on this device: sync is off and makes no requests. */
  | { state: 'not-configured' }
  /** Configured, but no sync has finished since the app opened. */
  | { state: 'idle'; lastSyncAt: number | null }
  | { state: 'syncing'; lastSyncAt: number | null }
  /** The last sync succeeded at `at`. */
  | { state: 'ok'; at: number }
  /** The last sync failed; `lastSyncAt` is the last success, if any. */
  | { state: 'error'; reason: SyncErrorReason; message: string; lastSyncAt: number | null }

export type PassphraseCheck = { ok: true } | { ok: false; reason: SyncErrorReason; message: string }

export interface SyncEngine {
  getStatus(): SyncStatus
  /** Called on every status change. Returns an unsubscribe function. */
  subscribe(listener: (status: SyncStatus) => void): () => void
  /**
   * Asks for a sync soon (debounced). Call it after a study session, on focus
   * or reconnect. Does nothing without a passphrase, and doesn't retry a
   * passphrase the server already rejected, in any tab or before a reload
   * (use `syncNow`).
   */
  requestSync(): void
  /** Syncs right away (after any sync in progress) and resolves with the resulting status. */
  syncNow(): Promise<SyncStatus>
  /** Tries `passphrase` against the server without saving it or touching progress. */
  checkPassphrase(passphrase: string): Promise<PassphraseCheck>
  /** Saves (and syncs with) a passphrase, or removes it with null. */
  setPassphrase(passphrase: string | null): Promise<SyncStatus>
  /** Cancels a pending debounced sync and stops further ones. */
  dispose(): void
}

export interface SyncEngineOptions {
  /** Returns the open store; called for every sync, since the store can close and reopen. */
  getStore: () => Promise<ProgressStore>
  /** Defaults to `createSyncApi()` on the global `fetch`. */
  api?: SyncApi
  /** False when the device is known to be offline; such syncs fail fast with `offline`. */
  isOnline?: () => boolean
  /** Quiet period for `requestSync` (default 2 s). */
  debounceMs?: number
  maxAttempts?: number
  backoff?: (attempt: number) => Promise<void>
  now?: () => number
}

export const DEFAULT_DEBOUNCE_MS = 2000

const errorStatus = (err: SyncError, lastSyncAt: number | null): SyncStatus => ({
  state: 'error',
  reason: err.reason,
  message: err.message,
  lastSyncAt,
})

const toSyncError = (err: unknown) =>
  err instanceof SyncError ? err : new SyncError('store', { cause: err })

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const api = options.api ?? createSyncApi()
  const isOnline = options.isOnline ?? (() => true)
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const listeners = new Set<(status: SyncStatus) => void>()

  let status: SyncStatus = { state: 'idle', lastSyncAt: null }
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The sync loop, while one runs. */
  let running: Promise<void> | undefined
  /** A sync asked for while one runs (at most one is queued); `manual` if any asker was. */
  let pending: { manual: boolean } | undefined
  let disposed = false

  const setStatus = (next: SyncStatus) => {
    status = next
    for (const l of listeners) l(next)
  }

  const lastSuccess = (): number | null =>
    status.state === 'ok' ? status.at : status.state === 'not-configured' ? null : status.lastSyncAt

  async function syncOnce(manual: boolean): Promise<void> {
    let store: ProgressStore
    let passphrase: string | null
    let lastSyncAt: number | null
    let rejected = false
    try {
      store = await options.getStore()
      passphrase = await store.getSyncPassphrase()
      lastSyncAt = (await store.getMeta()).lastSyncAt
      if (passphrase !== null) rejected = await store.isSyncPassphraseRejected(passphrase)
    } catch (err) {
      setStatus(errorStatus(toSyncError(err), lastSuccess()))
      return
    }
    if (passphrase === null) {
      setStatus({ state: 'not-configured' })
      return
    }
    if (!manual && rejected) {
      // Rejected before (maybe in another tab or before a reload): show it, don't retry.
      setStatus(errorStatus(new SyncError('auth', { status: 401 }), lastSyncAt))
      return
    }
    if (!isOnline()) {
      setStatus(errorStatus(new SyncError('offline'), lastSyncAt))
      return
    }
    setStatus({ state: 'syncing', lastSyncAt })
    let result: SyncResult
    try {
      result = await runSync({
        store,
        api,
        passphrase,
        maxAttempts: options.maxAttempts,
        backoff: options.backoff,
        now: options.now,
      })
    } catch (err) {
      const e = toSyncError(err)
      if (e.reason === 'auth') {
        await store.markSyncPassphraseRejected(passphrase).catch(() => {})
      }
      setStatus(errorStatus(e, lastSyncAt))
      return
    }
    if (rejected) await store.markSyncPassphraseRejected(null).catch(() => {})
    setStatus({ state: 'ok', at: result.at })
  }

  async function drain(): Promise<void> {
    try {
      while (pending && !disposed) {
        const { manual } = pending
        pending = undefined
        await syncOnce(manual)
      }
    } finally {
      running = undefined
    }
  }

  /** Queues a sync; starts the loop unless it is already running (which picks it up). */
  function schedule(manual: boolean): Promise<void> {
    pending = { manual: manual || (pending?.manual ?? false) }
    // `pending` is set, so drain awaits at least once and `running` is assigned first.
    running ??= drain()
    return running
  }

  const cancelTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const engine: SyncEngine = {
    getStatus: () => status,

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    requestSync() {
      if (disposed) return
      cancelTimer()
      timer = setTimeout(() => {
        timer = undefined
        void schedule(false)
      }, debounceMs)
    },

    async syncNow() {
      if (disposed) return status
      cancelTimer()
      await schedule(true)
      return status
    },

    async checkPassphrase(passphrase) {
      if (!isOnline()) {
        return { ok: false, reason: 'offline', message: new SyncError('offline').message }
      }
      const clean = passphrase.trim()
      if (!isSyncPassphrase(clean)) {
        const reason = 'invalid-passphrase'
        return { ok: false, reason, message: new SyncError(reason).message }
      }
      try {
        await api.pull(clean)
        return { ok: true }
      } catch (err) {
        const e = toSyncError(err)
        return { ok: false, reason: e.reason, message: e.message }
      }
    },

    async setPassphrase(passphrase) {
      try {
        const store = await options.getStore()
        await store.setSyncPassphrase(passphrase)
      } catch (err) {
        if (err instanceof TypeError) throw err // invalid passphrase: the caller's to show
        setStatus(errorStatus(toSyncError(err), lastSuccess()))
        return status
      }
      if (passphrase === null) {
        cancelTimer()
        setStatus({ state: 'not-configured' })
        // Queue a run after any sync in progress: it finds no passphrase, makes no
        // request and leaves the status at not-configured.
        await schedule(false)
        return status
      }
      return engine.syncNow()
    },

    dispose() {
      disposed = true
      cancelTimer()
      listeners.clear()
    },
  }
  return engine
}
