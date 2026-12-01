import { useSyncEngine, useSyncStatus, type SyncStatus } from '../sync'

function formatTime(at: number, now = Date.now()): string {
  const d = new Date(at)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

function describe(status: SyncStatus): { label: string; tone: string } {
  switch (status.state) {
    case 'not-configured':
      return { label: 'Sync off', tone: 'text-text-muted' }
    case 'idle':
      return {
        label: status.lastSyncAt ? `Synced ${formatTime(status.lastSyncAt)}` : 'Not synced yet',
        tone: 'text-text-muted',
      }
    case 'syncing':
      return { label: 'Syncing…', tone: 'text-text-muted' }
    case 'ok':
      return { label: `Synced ${formatTime(status.at)}`, tone: 'text-success' }
    case 'error':
      if (status.reason === 'offline') return { label: 'Offline', tone: 'text-warning' }
      if (status.reason === 'auth') return { label: 'Sync: wrong passphrase', tone: 'text-danger' }
      return { label: 'Sync failed', tone: 'text-danger' }
  }
}

/** Minimal sync status for the shell, with a "Sync now" button once sync is set up. */
export function SyncIndicator() {
  const status = useSyncStatus()
  const engine = useSyncEngine()
  const { label, tone } = describe(status)
  const canSync = status.state !== 'not-configured' && status.state !== 'syncing'
  return (
    <div className="flex items-center justify-end gap-2 text-xs">
      <p
        role="status"
        className={tone}
        title={status.state === 'error' ? status.message : undefined}
      >
        {label}
      </p>
      {canSync && (
        <button
          type="button"
          onClick={() => void engine.syncNow()}
          className="min-h-8 rounded-md px-2 text-text-muted hover:bg-surface-raised hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Sync now
        </button>
      )}
    </div>
  )
}
