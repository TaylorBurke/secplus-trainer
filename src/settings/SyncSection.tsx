import { useEffect, useState, type FormEvent } from 'react'
import { Badge, Button } from '../components/ui'
import { useProgressStore } from '../store'
import { useSyncEngine, useSyncStatus, type SyncStatus } from '../sync'
import { Field, Section } from './fields'

const REASON_LABELS: Record<string, string> = {
  auth: 'Wrong passphrase',
  offline: 'Offline',
  network: 'Server unreachable',
}

function formatWhen(at: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(at),
  )
}

function lastSyncAt(status: SyncStatus): number | null {
  if (status.state === 'ok') return status.at
  if (status.state === 'not-configured') return null
  return status.lastSyncAt
}

/** Whether a passphrase is saved on this device; undefined while it loads. */
function useHasPassphrase(): { has: boolean | undefined; readError: boolean } {
  const { store } = useProgressStore()
  const [has, setHas] = useState<boolean>()
  const [readError, setReadError] = useState(false)
  useEffect(() => {
    if (!store) return
    let active = true
    let latest = 0
    const read = () => {
      const mine = ++latest
      return store.getSyncPassphrase().then(
        (p) => {
          if (!active || mine !== latest) return
          setHas(p !== null)
          setReadError(false)
        },
        () => {
          if (active && mine === latest) setReadError(true)
        },
      )
    }
    void read()
    const off = store.subscribe((c) => {
      if (c.store === 'meta' && !store.closed) void read()
    })
    return () => {
      active = false
      off()
    }
  }, [store])
  return { has, readError }
}

export function SyncSection() {
  const engine = useSyncEngine()
  const status = useSyncStatus()
  const { has: saved, readError } = useHasPassphrase()
  const [changing, setChanging] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  // If the saved state can't be read, show the form (with an error) rather than nothing.
  const showForm = saved === false || changing || (saved === undefined && readError)

  async function save(e: FormEvent) {
    e.preventDefault()
    const passphrase = value.trim()
    setBusy(true)
    setError(undefined)
    try {
      // Check first: a wrong passphrase is reported and nothing is stored.
      const check = await engine.checkPassphrase(passphrase)
      if (!check.ok) {
        setError(check.message)
        return
      }
      await engine.setPassphrase(passphrase)
      setValue('')
      setChanging(false)
    } catch {
      setError('Could not save the passphrase. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    try {
      await engine.setPassphrase(null)
      setChanging(false)
      setValue('')
      setError(undefined)
    } catch {
      setError('Could not remove the passphrase. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const when = lastSyncAt(status)

  return (
    <Section id="settings-sync" title="Sync">
      <p className="text-sm text-text-muted">
        Sync your progress between devices with a passphrase. Without one, everything stays on this
        device.
      </p>

      {showForm ? (
        <form onSubmit={save} className="flex flex-col gap-3" noValidate>
          <Field
            id="sync-passphrase"
            label="Sync passphrase"
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={
              error ??
              (readError && saved === undefined
                ? 'Could not read the saved passphrase on this device. You can enter one again.'
                : undefined)
            }
            hint="It is checked against the server before it is saved."
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || value.trim() === ''}>
              {busy ? 'Checking…' : 'Save passphrase'}
            </Button>
            {changing && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setChanging(false)
                  setValue('')
                  setError(undefined)
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      ) : saved ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">Passphrase saved</Badge>
          <Button variant="secondary" onClick={() => setChanging(true)} disabled={busy}>
            Change
          </Button>
          <Button variant="ghost" onClick={() => void remove()} disabled={busy}>
            Remove
          </Button>
        </div>
      ) : null}
      {!showForm && error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <p className="text-xs text-text-muted">
        The passphrase is stored on this device unencrypted. Remove it before sharing this browser.
      </p>

      {saved && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <p role="status" className="text-sm">
            <SyncStatusText status={status} />
          </p>
          {when !== null && (
            <p className="text-sm text-text-muted">Last sync: {formatWhen(when)}</p>
          )}
          <div>
            <Button
              variant="secondary"
              onClick={() => void engine.syncNow()}
              disabled={status.state === 'syncing'}
            >
              Sync now
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}

function SyncStatusText({ status }: { status: SyncStatus }) {
  switch (status.state) {
    case 'not-configured':
    case 'idle':
      return <span className="text-text-muted">Not synced yet.</span>
    case 'syncing':
      return <span className="text-text-muted">Syncing…</span>
    case 'ok':
      return <span className="text-success">Up to date.</span>
    case 'error':
      return (
        <span className="text-danger">
          <strong>{REASON_LABELS[status.reason] ?? 'Sync failed'}.</strong> {status.message}
        </span>
      )
  }
}
