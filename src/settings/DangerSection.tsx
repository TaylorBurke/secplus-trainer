import { useState } from 'react'
import { Button } from '../components/ui'
import { emptyExport } from '../lib/backup'
import { useProgressStore } from '../store'
import { Field, Section } from './fields'

export const RESET_PHRASE = 'reset'

export function DangerSection() {
  const { store } = useProgressStore()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()

  const armed = typed.trim().toLowerCase() === RESET_PHRASE

  async function reset() {
    if (!store || !armed) return
    setBusy(true)
    try {
      const { deviceId } = await store.getMeta()
      await store.importAll(emptyExport(deviceId))
      setMessage({ kind: 'ok', text: 'Local progress was reset.' })
      setOpen(false)
      setTyped('')
    } catch {
      setMessage({ kind: 'error', text: 'Could not reset. Your progress was not changed.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section id="settings-danger" title="Danger zone" tone="danger">
      <p className="text-sm text-text-muted">
        Reset deletes all quiz, card and PBQ progress, finished reads and favourites, flagged items,
        activity and study settings on this device. It does not clear the synced copy: if sync is
        on, the next sync brings the synced progress back. Export a backup first.
      </p>
      {!open ? (
        <div>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Reset local progress…
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void reset()
          }}
        >
          <Field
            id="reset-confirm"
            label={`Type "${RESET_PHRASE}" to confirm`}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={!armed || busy || !store}
              className="!bg-danger !text-background"
            >
              Reset all local progress
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setOpen(false)
                setTyped('')
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`text-sm ${message.kind === 'error' ? 'text-danger' : 'text-success'}`}
        >
          {message.text}
        </p>
      )}
    </Section>
  )
}
