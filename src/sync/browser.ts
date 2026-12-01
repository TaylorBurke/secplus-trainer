/**
 * The app's sync engine and its browser triggers. The logic lives in
 * `src/lib/sync`; this file only wires it to the shared store, `fetch` and
 * window events.
 */
import { createSyncEngine, type SyncEngine, type SyncStatus } from '../lib/sync'
import { getProgressStore } from '../store'

let shared: SyncEngine | undefined

/** The app-wide engine on the shared progress store, created on first use (no requests until asked). */
export function getSyncEngine(): SyncEngine {
  shared ??= createSyncEngine({
    getStore: getProgressStore,
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  })
  return shared
}

/**
 * Asks for a sync soon (debounced, never concurrent). Quiz, card and PBQ
 * screens call this when a session ends. Without a passphrase it does nothing.
 */
export function requestSync(): void {
  getSyncEngine().requestSync()
}

/** Syncs right away ("Sync now"); resolves with the resulting status. */
export function syncNow(): Promise<SyncStatus> {
  return getSyncEngine().syncNow()
}

/**
 * Requests a sync whenever the device comes back online or the tab regains
 * focus, and when it goes offline (so the status shows "offline" at once,
 * without a request). Returns a function that removes the listeners.
 */
export function attachSyncTriggers(engine: SyncEngine, target: Window = window): () => void {
  const request = () => engine.requestSync()
  const onVisible = () => {
    if (target.document.visibilityState === 'visible') engine.requestSync()
  }
  target.addEventListener('online', request)
  target.addEventListener('offline', request)
  target.addEventListener('focus', request)
  target.document.addEventListener('visibilitychange', onVisible)
  return () => {
    target.removeEventListener('online', request)
    target.removeEventListener('offline', request)
    target.removeEventListener('focus', request)
    target.document.removeEventListener('visibilitychange', onVisible)
  }
}

let stop: (() => void) | undefined

/**
 * Starts sync for the app: one sync now (app open), then on reconnect and
 * focus. Calling it again does nothing until the returned stop function runs.
 */
export function startSync(engine: SyncEngine = getSyncEngine()): () => void {
  if (!stop) {
    const detach = attachSyncTriggers(engine)
    // Automatic, not manual: a passphrase already rejected (this or another tab) isn't retried.
    engine.requestSync({ immediate: true })
    stop = () => {
      detach()
      stop = undefined
    }
  }
  return stop
}
