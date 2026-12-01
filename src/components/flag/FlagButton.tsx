import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { holdShortcuts } from '../../shortcuts'
import { REASON_LABELS } from '../../lib/flags'
import {
  FlagChangedError,
  FLAG_REASONS,
  MAX_FLAG_NOTE_LENGTH,
  useFlag,
  useProgressStore,
} from '../../store'
import type { FlagReason } from '../../store'
import { requestSync } from '../../sync'
import { Button } from '../ui'
import { inputClass } from '../../settings/fields'

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * "Flag" button for a question, card or PBQ, with the dialog it opens. Shows
 * "Flagged" while the item has an open flag; the dialog then edits or removes
 * it. A resolved flag counts as not flagged, so the item can be flagged again.
 */
export function FlagButton({ itemId, className = '' }: { itemId: string; className?: string }) {
  const { data: flag } = useFlag(itemId)
  const [open, setOpen] = useState(false)
  const openerRef = useRef<HTMLButtonElement>(null)
  const active = flag && !flag.resolved ? flag : undefined
  const close = useCallback(() => setOpen(false), [])

  return (
    <>
      <Button
        ref={openerRef}
        variant="ghost"
        className={className}
        aria-haspopup="dialog"
        aria-label={active ? 'Flagged, edit this flag' : 'Flag this item'}
        onClick={() => setOpen(true)}
      >
        {active ? 'Flagged' : 'Flag'}
      </Button>
      {open && <FlagDialog itemId={itemId} existing={active} onClose={close} opener={openerRef} />}
    </>
  )
}

function FlagDialog({
  itemId,
  existing,
  onClose,
  opener,
}: {
  itemId: string
  existing?: { reason: FlagReason; note: string; updatedAt: number }
  onClose: () => void
  opener: React.RefObject<HTMLButtonElement | null>
}) {
  const { store } = useProgressStore()
  const [reason, setReason] = useState<FlagReason>(existing?.reason ?? 'wrong-answer')
  const [note, setNote] = useState(existing?.note ?? '')
  const [dirty, setDirty] = useState(false)
  const [seen, setSeen] = useState(existing?.updatedAt)
  // The stored flag changed while the dialog is open (say, synced from another
  // device): show the new values unless the user has started editing.
  if (existing && existing.updatedAt !== seen) {
    setSeen(existing.updatedAt)
    if (!dirty) {
      setReason(existing.reason)
      setNote(existing.note)
    }
  }
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const firstRef = useRef<HTMLSelectElement>(null)
  const titleId = useId()

  useEffect(() => {
    const release = holdShortcuts((e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    })
    const onFocusIn = (e: FocusEvent) => {
      if (!dialogRef.current?.contains(e.target as Node)) firstRef.current?.focus()
    }
    document.addEventListener('focusin', onFocusIn)
    firstRef.current?.focus()
    const opened = opener.current
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      release()
      if (opened?.isConnected) opened.focus()
    }
  }, [onClose, opener])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const items = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    ).filter((el) => !(el as HTMLButtonElement).disabled)
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    const current = document.activeElement
    if (e.shiftKey && current === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && current === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const run = async (work: () => Promise<unknown>, failure: string) => {
    if (!store || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await work()
      requestSync()
      onClose()
    } catch (e) {
      setError(
        e instanceof FlagChangedError
          ? 'This flag was resolved or removed elsewhere. Save again to raise it afresh.'
          : failure,
      )
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        // A stray click outside shouldn't throw away a note that hasn't been saved.
        const unsaved = note.trim() !== (existing?.note ?? '').trim()
        if (unsaved && !window.confirm('Discard your unsaved note?')) return
        onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-5 text-text"
      >
        <h2 id={titleId} className="text-lg font-bold">
          Flag this item
        </h2>
        <p className="text-sm text-text-muted">
          Tell the author what looks wrong with <span className="font-mono">{itemId}</span>.
        </p>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Reason
          <select
            ref={firstRef}
            className={inputClass}
            value={reason}
            onChange={(e) => {
              setDirty(true)
              setReason(e.target.value as FlagReason)
            }}
          >
            {FLAG_REASONS.map((r) => (
              <option key={r} value={r}>
                {REASON_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Note (optional)
          <textarea
            className={`${inputClass} min-h-24 py-2`}
            value={note}
            maxLength={MAX_FLAG_NOTE_LENGTH}
            onChange={(e) => {
              setDirty(true)
              setNote(e.target.value)
            }}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!store || busy}
            onClick={() =>
              void run(
                () =>
                  store!.saveFlag(
                    itemId,
                    { reason, note: note.trim() },
                    { onlyIfOpen: !!existing },
                  ),
                'Could not save the flag.',
              )
            }
          >
            {existing ? 'Update flag' : 'Save flag'}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {existing && (
            <Button
              variant="ghost"
              disabled={!store || busy}
              onClick={() =>
                void run(() => store!.deleteFlag(itemId), 'Could not remove the flag.')
              }
            >
              Remove flag
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
