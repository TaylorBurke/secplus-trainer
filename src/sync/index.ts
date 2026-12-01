/**
 * Public API of client sync. UI code imports from here only, never from
 * `src/lib/sync/*` directly.
 */
export {
  SYNC_ERROR_MESSAGES,
  SyncError,
  type PassphraseCheck,
  type SyncEngine,
  type SyncErrorReason,
  type SyncStatus,
} from '../lib/sync'
export { attachSyncTriggers, getSyncEngine, requestSync, startSync, syncNow } from './browser'
export { useSyncEngine, useSyncStatus } from './hooks'
export { SyncEngineProvider } from './SyncEngineProvider'
