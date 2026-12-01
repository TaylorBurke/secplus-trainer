import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button } from '../components/ui'
import { content as bundled } from '../lib/content/loader'
import {
  buildFlagExport,
  flagsFileName,
  makeItemLookup,
  objectiveLink,
  REASON_LABELS,
  TYPE_LABELS,
  type FlagContent,
} from '../lib/flags'
import { useFlags, useProgressStore } from '../store'
import { Section } from './fields'

const bundledContent: FlagContent = { ...bundled, cards: bundled.decks.flatMap((d) => d.cards) }

export function FlaggedSection({ content = bundledContent }: { content?: FlagContent }) {
  const { store } = useProgressStore()
  const { data: flags, error } = useFlags()
  const lookup = useMemo(() => makeItemLookup(content), [content])
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>()

  const run = async (work: () => Promise<unknown>, failure: string) => {
    setMessage(undefined)
    try {
      await work()
    } catch {
      setMessage({ kind: 'error', text: failure })
    }
  }

  function exportFlags() {
    if (!flags) return
    const json = JSON.stringify(buildFlagExport(flags, lookup), null, 2)
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = flagsFileName()
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    setMessage({ kind: 'ok', text: `Exported ${a.download}.` })
  }

  return (
    <Section id="settings-flagged" title="Flagged items">
      <p className="text-sm text-text-muted">
        Questions, cards and PBQs you flagged as wrong, unclear or mistyped. Export them to fix the
        content.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not load flags: {error.message}
        </p>
      )}
      {flags && flags.length === 0 && <p className="text-sm">No flagged items.</p>}
      {flags && flags.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Flagged items">
          {flags.map((f) => {
            const info = lookup(f.id)
            const link = objectiveLink(info)
            return (
              <li key={f.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm break-all">{f.id}</span>
                  <Badge>{TYPE_LABELS[info.type]}</Badge>
                  <Badge tone="warning">{REASON_LABELS[f.reason]}</Badge>
                  {f.resolved && <Badge tone="success">Resolved</Badge>}
                </div>
                {info.text && (
                  <p className="text-sm text-text-muted [overflow-wrap:anywhere]">{info.text}</p>
                )}
                {f.note && <p className="text-sm [overflow-wrap:anywhere]">{f.note}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  {link && (
                    <Link
                      to={link}
                      className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline"
                      aria-label={`Objective ${info.objective} for ${f.id}`}
                    >
                      Objective {info.objective}
                    </Link>
                  )}
                  <Button
                    variant="secondary"
                    disabled={!store}
                    onClick={() =>
                      void run(
                        () => store!.setFlagResolved(f.id, !f.resolved),
                        'Could not update that flag.',
                      )
                    }
                    aria-label={`${f.resolved ? 'Reopen' : 'Resolve'} flag on ${f.id}`}
                  >
                    {f.resolved ? 'Reopen' : 'Resolve'}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!store}
                    onClick={() =>
                      void run(() => store!.deleteFlag(f.id), 'Could not delete that flag.')
                    }
                    aria-label={`Delete flag on ${f.id}`}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`text-sm ${message.kind === 'error' ? 'text-danger' : ''}`}
        >
          {message.text}
        </p>
      )}
      <div>
        <Button variant="secondary" onClick={exportFlags} disabled={!flags || flags.length === 0}>
          Export flags
        </Button>
      </div>
    </Section>
  )
}
