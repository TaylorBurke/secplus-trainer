/**
 * Why a sync did not complete. Each reason has a fixed user-facing message
 * (`SYNC_ERROR_MESSAGES`), so the UI can show it as is.
 */
export type SyncErrorReason =
  /** The browser reports no network; nothing was sent. */
  | 'offline'
  /** The request failed before a response (DNS, TLS, dropped connection). */
  | 'network'
  /** 401: the passphrase was rejected. */
  | 'auth'
  /** The passphrase has characters an HTTP header can't carry (checked before sending). */
  | 'invalid-passphrase'
  /** 413, or the local blob is over the server limit before sending. */
  | 'too-large'
  /** Still getting 412 after the bounded retries (another device kept writing). */
  | 'conflict'
  /** 503: the server has no passphrase hash or KV binding. */
  | 'unavailable'
  /** The synced copy can't be read (newer app version, or damaged); it is never overwritten. */
  | 'remote-invalid'
  /** The synced copy is from a newer schema than this app reads; update this device. */
  | 'app-outdated'
  /** The local progress store failed (for example it closed after an update). */
  | 'store'
  /** Any other unexpected response. */
  | 'server'
  /** Cancelled through its `AbortSignal` (the passphrase changed or was removed). */
  | 'aborted'

export const SYNC_ERROR_MESSAGES: Record<SyncErrorReason, string> = {
  offline: "You're offline. Sync will run again when you reconnect.",
  network: "Couldn't reach the sync server. It will try again later.",
  auth: 'The sync passphrase was rejected. Check it in Settings.',
  'invalid-passphrase':
    'A sync passphrase can only contain printable ASCII characters (no accented letters, curly quotes or line breaks).',
  'too-large': 'Your progress is too large to sync (over 2 MiB). Export a backup instead.',
  conflict: 'Another device was syncing at the same time. It will try again later.',
  unavailable: 'Sync is not set up on the server.',
  'remote-invalid':
    'The synced copy was saved by a newer version of the app or is damaged. Reload the page to update.',
  'app-outdated':
    'The synced copy was saved by a newer version of the app. Update the app on this device (reload the page).',
  store: "Couldn't read your local progress. Reload the page.",
  server: 'The sync server returned an unexpected response.',
  aborted: 'Sync was cancelled because the passphrase changed.',
}

export class SyncError extends Error {
  readonly reason: SyncErrorReason
  /** HTTP status, when the error came from a response. */
  readonly status?: number

  constructor(reason: SyncErrorReason, options: { status?: number; cause?: unknown } = {}) {
    super(SYNC_ERROR_MESSAGES[reason], { cause: options.cause })
    this.name = 'SyncError'
    this.reason = reason
    this.status = options.status
  }
}
