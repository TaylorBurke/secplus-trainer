import { useRef, useState } from 'react'
import { Button } from '../components/ui'
import { backupFileName, exportCounts, restamp, type ExportCounts } from '../lib/backup'
import {
  MAX_EXPORT_BYTES,
  parseProgressExport,
  ProgressImportError,
  useProgressStore,
  type ProgressExport,
} from '../store'
import { Section } from './fields'

interface Pending {
  fileName: string
  parsed: ProgressExport
  counts: ExportCounts
}

function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsText(file)
  })
}

function Counts({ counts }: { counts: ExportCounts }) {
  return (
    <ul className="list-disc pl-5 text-sm">
      <li>{counts.questions} questions with attempts</li>
      <li>{counts.cards} cards with review history</li>
      <li>{counts.pbqs} PBQs with results</li>
      <li>
        {counts.days} {counts.days === 1 ? 'day' : 'days'} of study activity
      </li>
      <li>
        {counts.flags} flagged {counts.flags === 1 ? 'item' : 'items'}
      </li>
      <li>
        {counts.reads} {counts.reads === 1 ? 'read' : 'reads'} finished, {counts.favourites}{' '}
        {counts.favourites === 1 ? 'favourite' : 'favourites'}
      </li>
      <li>{counts.settings ? 'Study settings included' : 'No study settings'}</li>
    </ul>
  )
}

export function BackupSection() {
  const { store } = useProgressStore()
  const fileInput = useRef<HTMLInputElement>(null)
  const pick = useRef(0)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()
  const [pending, setPending] = useState<Pending>()
  const [busy, setBusy] = useState(false)

  async function exportJson() {
    if (!store) return
    setMessage(undefined)
    try {
      const blob = new Blob([JSON.stringify(await store.exportAll(), null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = backupFileName()
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setMessage({ kind: 'ok', text: `Exported ${a.download}.` })
    } catch {
      setMessage({ kind: 'error', text: 'Could not export your progress.' })
    }
  }

  async function choose(file: File | undefined) {
    const mine = ++pick.current
    setMessage(undefined)
    setPending(undefined)
    // Reset the input so picking the same file again still fires a change.
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    try {
      if (file.size > MAX_EXPORT_BYTES) {
        throw new ProgressImportError('File is larger than 5 MB')
      }
      let text: string
      try {
        text = await readText(file)
      } catch {
        if (mine === pick.current) {
          setMessage({ kind: 'error', text: "Couldn't read that file. Try choosing it again." })
        }
        return
      }
      const blob: unknown = JSON.parse(text)
      const parsed = parseProgressExport(blob)
      if (mine !== pick.current) return // a newer pick replaced this one
      setPending({ fileName: file.name, parsed, counts: exportCounts(parsed) })
    } catch (e) {
      if (mine !== pick.current) return
      setMessage({
        kind: 'error',
        text:
          e instanceof ProgressImportError
            ? `This file cannot be imported: ${e.message}.`
            : 'This file is not valid JSON, so it cannot be imported.',
      })
    }
  }

  function clearFile() {
    setPending(undefined)
    if (fileInput.current) fileInput.current.value = ''
  }

  async function confirmImport() {
    if (!store || !pending) return
    setBusy(true)
    try {
      await store.importAll(restamp(pending.parsed))
      setMessage({ kind: 'ok', text: `Imported ${pending.fileName}. Your progress was replaced.` })
      clearFile()
    } catch {
      setMessage({ kind: 'error', text: 'The import failed. Your progress was not changed.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section id="settings-backup" title="Backup">
      <p className="text-sm text-text-muted">
        Save all your progress to a JSON file, or restore it from one.
      </p>
      <div>
        <Button variant="secondary" onClick={() => void exportJson()} disabled={!store}>
          Export progress
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="import-file" className="text-sm font-medium">
          Import from a backup file
        </label>
        <input
          ref={fileInput}
          id="import-file"
          type="file"
          accept="application/json,.json"
          disabled={!store || busy}
          onChange={(e) => void choose(e.target.files?.[0])}
          className="min-h-11 text-base text-text file:mr-3 file:min-h-11 file:rounded-md file:border file:border-border file:bg-surface-raised file:px-4 file:text-sm file:font-semibold file:text-text"
        />
      </div>

      {pending && (
        <div
          role="group"
          aria-labelledby="import-preview"
          className="flex flex-col gap-3 rounded-md border border-warning p-3"
        >
          <h3 id="import-preview" className="font-semibold">
            Import preview: {pending.fileName}
          </h3>
          <p className="text-sm text-text-muted">
            Exported {new Date(pending.parsed.exportedAt).toLocaleString()}. This file contains:
          </p>
          <Counts counts={pending.counts} />
          <p className="text-sm font-medium text-warning">
            Importing replaces all progress on this device with the file&apos;s contents. Anything
            not in the file is lost on this device. Records in this file replace the same records
            everywhere; with sync on, progress that isn&apos;t in the file may come back from the
            server on the next sync. Export first if you want to keep your current progress.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void confirmImport()} disabled={busy}>
              Replace my progress with this file
            </Button>
            <Button variant="ghost" onClick={clearFile} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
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
