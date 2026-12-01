import { useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { content } from '../lib/content/loader'
import {
  arrangeRows,
  buildObjectiveRows,
  countBy,
  FILTER_MODES,
  SORT_MODES,
  type DomainInfo,
  type DomainRow,
  type FilterMode,
  type ObjectiveRow,
  type SortMode,
} from '../lib/objectives'
import type { Confidence } from '../lib/readiness'
import { useQuizStats, useReadiness } from '../store'
import { Badge, Button, EmptyState, ProgressBar } from '../components/ui'

const bundledDomains: DomainInfo[] = (content.objectives?.domains ?? []).map((d) => ({
  id: d.id,
  title: d.title,
  weight: d.weight,
  objectives: d.objectives,
}))
const bundledCards = content.decks.flatMap((d) => d.cards)

const selectClass =
  'min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 text-base text-text'
const actionClass =
  'inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-raised px-4 text-sm font-semibold text-text hover:border-text-muted'

const pct = (v: number) => `${Math.round(v * 100)}%`

const CONFIDENCE: Record<Confidence, { label: string; tone: 'neutral' | 'warning' | 'success' }> = {
  low: { label: 'Low confidence', tone: 'neutral' },
  medium: { label: 'Medium confidence', tone: 'warning' },
  high: { label: 'High confidence', tone: 'success' },
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className={`size-4 shrink-0 transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M7 4l6 6-6 6" />
    </svg>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="text-sm font-semibold">{value}</dd>
    </div>
  )
}

function ObjectiveItem({ o }: { o: ObjectiveRow }) {
  const [open, setOpen] = useState(false)
  const panel = useId()
  const conf = CONFIDENCE[o.confidence]
  return (
    <li className="rounded-md border border-border bg-surface">
      <h3 className="text-base">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(!open)}
          className="flex min-h-11 w-full flex-col gap-2 p-3 text-start"
        >
          <span className="flex items-start gap-2">
            <Chevron open={open} />
            <span className="min-w-0 flex-1 text-sm font-semibold break-words">
              {o.id} {o.title}
            </span>
            <span className="shrink-0 text-sm font-semibold">{pct(o.mastery)}</span>
          </span>
          <ProgressBar value={o.mastery * 100} label={`Mastery of ${o.id}`} />
        </button>
      </h3>
      <div id={panel} hidden={!open} className="flex flex-col gap-3 border-t border-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={conf.tone}>{conf.label}</Badge>
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label="Mastery" value={pct(o.mastery)} />
          <Fact label="Questions seen" value={`${o.questionsSeen} / ${o.questionsTotal}`} />
          <Fact label="Accuracy" value={o.accuracy === null ? 'No attempts' : pct(o.accuracy)} />
          <Fact label="Cards" value={String(o.cards)} />
          <Fact label="PBQs" value={String(o.pbqs)} />
        </dl>
        <div>
          <h4 className="mb-1 text-xs font-semibold text-text-muted">Topics</h4>
          <ul className="flex flex-wrap gap-1.5" aria-label={`Topics for ${o.id}`}>
            {o.topics.map((t) => (
              <li key={t}>
                <Badge className="break-words">{t}</Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {o.questionsTotal > 0 && (
            <Link
              to={`/quiz?objective=${encodeURIComponent(o.id)}`}
              className={actionClass}
              aria-label={`Quiz this objective: ${o.id}`}
            >
              Quiz this objective
            </Link>
          )}
          <Link
            to={`/cards?objective=${encodeURIComponent(o.id)}`}
            className={actionClass}
            aria-label={`Study cards for ${o.id}`}
          >
            Study cards
          </Link>
        </div>
      </div>
    </li>
  )
}

function DomainItem({ d, open, onToggle }: { d: DomainRow; open: boolean; onToggle: () => void }) {
  const panel = useId()
  const conf = CONFIDENCE[d.confidence]
  return (
    <li className="rounded-lg border border-border bg-surface">
      <h2 className="text-lg">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => onToggle()}
          className="flex min-h-11 w-full flex-col gap-2 p-4 text-start"
        >
          <span className="flex items-start gap-2">
            <Chevron open={open} />
            <span className="min-w-0 flex-1 font-semibold break-words">
              Domain {d.id}: {d.title}
            </span>
            <span className="shrink-0 font-semibold">{pct(d.mastery)}</span>
          </span>
          <ProgressBar value={d.mastery * 100} label={`Mastery of domain ${d.id}`} />
          <span className="flex flex-wrap items-center gap-2 text-sm font-normal text-text-muted">
            <span>{d.weight}% of the exam</span>
            <span aria-hidden="true">·</span>
            <span>{d.objectives.length} objectives</span>
            <Badge tone={conf.tone}>{conf.label}</Badge>
          </span>
        </button>
      </h2>
      <ul id={panel} hidden={!open} className="flex flex-col gap-2 p-3 pt-0">
        {d.objectives.map((o) => (
          <ObjectiveItem key={o.id} o={o} />
        ))}
      </ul>
    </li>
  )
}

export interface ObjectivesPageProps {
  /** Defaults to the bundled content; tests pass their own. */
  domains?: readonly DomainInfo[]
  questions?: readonly { id: string; objective: string }[]
  pbqs?: readonly { id: string; objective: string }[]
  cards?: readonly { id: string; objective: string }[]
}

export function ObjectivesPage({
  domains = bundledDomains,
  questions = content.questions,
  pbqs = content.pbqs,
  cards = bundledCards,
}: ObjectivesPageProps) {
  const [sort, setSort] = useState<SortMode>('exam')
  const [filter, setFilter] = useState<FilterMode>('all')
  const [openDomains, setOpenDomains] = useState<ReadonlySet<string>>(new Set())

  const weighted = useMemo(
    () => domains.map((d) => ({ id: d.id, weight: d.weight, objectives: d.objectives })),
    [domains],
  )
  const readiness = useReadiness({ questions, pbqs, cards, domains: weighted })
  const stats = useQuizStats(questions, weighted)
  const cardCounts = useMemo(() => countBy(cards), [cards])
  const pbqCounts = useMemo(() => countBy(pbqs), [pbqs])

  const rows = useMemo(
    () =>
      readiness.data && stats.data
        ? buildObjectiveRows({
            domains,
            readiness: readiness.data,
            stats: stats.data,
            cardCounts,
            pbqCounts,
          })
        : undefined,
    [domains, readiness.data, stats.data, cardCounts, pbqCounts],
  )
  const shown = useMemo(() => (rows ? arrangeRows(rows, sort, filter) : []), [rows, sort, filter])

  const error = readiness.error ?? stats.error
  if (error) {
    return (
      <p role="alert" className="rounded-md border border-danger px-3 py-2 text-danger">
        {error.message}
      </p>
    )
  }
  if (!rows) return <p className="text-text-muted">Loading your progress...</p>

  const allOpen = shown.length > 0 && shown.every((d) => openDomains.has(d.id))
  const toggleDomain = (id: string) =>
    setOpenDomains((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const setAll = () => setOpenDomains(allOpen ? new Set() : new Set(shown.map((d) => d.id)))
  const total = shown.reduce((n, d) => n + d.objectives.length, 0)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Sort
          <select
            className={selectClass}
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
          >
            {SORT_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Show
          <select
            className={selectClass}
            value={filter}
            onChange={(e) => setFilter(e.target.value as FilterMode)}
          >
            {FILTER_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <Button variant="secondary" onClick={setAll}>
          {allOpen ? 'Collapse domains' : 'Expand domains'}
        </Button>
      </div>
      <p className="text-sm text-text-muted" role="status">
        Showing {total} {total === 1 ? 'objective' : 'objectives'} in {shown.length}{' '}
        {shown.length === 1 ? 'domain' : 'domains'}. Mastery is an estimate, not an exam score.
      </p>
      {shown.length === 0 ? (
        <EmptyState
          title="No objectives match"
          description="Nothing fits that filter right now."
          action={<Button onClick={() => setFilter('all')}>Show all objectives</Button>}
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Domains">
          {shown.map((d) => (
            <DomainItem
              key={d.id}
              d={d}
              open={openDomains.has(d.id)}
              onToggle={() => toggleDomain(d.id)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
