import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Read } from '../lib/content'
import { content } from '../lib/content/loader'
import { buildSearchIndex, dailyRead, minutesFor, searchReads, seriesPosition } from '../lib/reads'
import { useReadStates } from '../store'
import { Badge, Card, EmptyState } from '../components/ui'
import { useClock } from '../home/useClock'
import { FavouriteButton } from './FavouriteButton'

export interface ReadsPageProps {
  /** Defaults to the bundled content; tests pass their own. */
  reads?: readonly Read[]
  /** Epoch ms; defaults to the current time. */
  now?: number
}

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'favourites', label: 'Favourites' },
] as const

type Filter = (typeof FILTERS)[number]['value']

const isFilter = (v: string | null): v is Filter => FILTERS.some((f) => f.value === v)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function ReadsPage({ reads = content.reads, now: nowProp }: ReadsPageProps) {
  // Query and filter live in the URL, so coming back from a read restores them.
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const rawFilter = params.get('show')
  const filter: Filter = isFilter(rawFilter) ? rawFilter : 'all'
  const clock = useClock(nowProp === undefined)
  const now = nowProp ?? clock
  const { data: states, loading, error } = useReadStates()
  const index = useMemo(() => buildSearchIndex(reads), [reads])
  const matches = useMemo(() => searchReads(index, query), [index, query])
  const today = useMemo(
    () => (states ? dailyRead(reads, states, now) : undefined),
    [reads, states, now],
  )

  const update = (key: string, value: string, fallback: string) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (value === fallback) next.delete(key)
        else next.set(key, value)
        return next
      },
      { replace: true },
    )
  }

  const shown = matches.filter((r) => {
    const s = states?.get(r.id)
    if (filter === 'unread') return s?.readAt == null
    if (filter === 'favourites') return s?.favourite === true
    return true
  })
  const finishedCount = reads.filter((r) => states?.get(r.id)?.readAt != null).length

  if (reads.length === 0) {
    return <EmptyState title="No reads yet" description="Case studies will appear here." />
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-text-muted">
        Short case studies, 3 to 5 minutes each, with two quick questions at the end. Some are made
        up and some really happened; you find out which at the end.
      </p>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
          Search reads
          <input
            type="search"
            value={query}
            onChange={(e) => update('q', e.target.value, '')}
            placeholder="Phishing, backups, 4.8…"
            className="min-h-11 rounded-md border border-border bg-surface px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </label>
        <div role="group" aria-label="Show" className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => update('show', f.value, 'all')}
              className={`min-h-11 flex-1 rounded-md border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-none ${
                filter === f.value
                  ? 'border-accent bg-surface-raised font-semibold text-accent'
                  : 'border-border text-text-muted hover:border-text-muted'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-text-muted" aria-live="polite">
        {error
          ? 'Your reading progress could not be loaded.'
          : loading
            ? plural(reads.length, 'read')
            : `${plural(shown.length, 'read')} shown · ${finishedCount} of ${reads.length} finished`}
      </p>

      {shown.length === 0 ? (
        <EmptyState
          title={filter === 'favourites' && !query ? 'No favourites yet' : 'No reads match'}
          description={
            filter === 'favourites' && !query
              ? 'Tap the star on a read to keep it here.'
              : 'Try another word, or show all reads.'
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((r) => {
            const s = states?.get(r.id)
            const pos = seriesPosition(reads, r)
            return (
              <li key={r.id}>
                <Card className="flex items-start gap-2">
                  <div className="flex flex-1 flex-col gap-1">
                    {pos && r.series && (
                      <p className="text-xs font-semibold text-accent">
                        {r.series.title} · Part {pos.part} of {pos.total}
                      </p>
                    )}
                    <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
                      <Link
                        to={`/reads/${r.id}`}
                        className="hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        {r.title}
                      </Link>
                    </h2>
                    <p className="text-sm text-text-muted">{r.summary}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      <span>{minutesFor(r)} min</span>
                      {r.objectives.map((o) => (
                        <Badge key={o}>{o}</Badge>
                      ))}
                      {today?.read.id === r.id && <Badge tone="accent">Today&apos;s read</Badge>}
                      {s?.readAt != null && <Badge tone="success">Read</Badge>}
                    </div>
                  </div>
                  <FavouriteButton id={r.id} title={r.title} favourite={s?.favourite ?? false} />
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
