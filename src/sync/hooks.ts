import { useContext, useSyncExternalStore } from 'react'
import type { SyncEngine, SyncStatus } from '../lib/sync'
import { getSyncEngine } from './browser'
import { SyncEngineContext } from './context'

/** The sync engine: `syncNow`, `requestSync`, `checkPassphrase`, `setPassphrase`. */
export function useSyncEngine(): SyncEngine {
  return useContext(SyncEngineContext) ?? getSyncEngine()
}

/**
 * The current sync status, kept up to date: `not-configured`, `idle`,
 * `syncing`, `ok` (with the time) or `error` (with a reason and message).
 */
export function useSyncStatus(): SyncStatus {
  const engine = useSyncEngine()
  return useSyncExternalStore(engine.subscribe, engine.getStatus)
}
