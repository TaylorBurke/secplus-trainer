import { useMemo, useState } from 'react'
import type { Domain, Pbq, PbqType } from '../../lib/content'
import { content } from '../../lib/content/loader'
import { pbqRegistry, type PbqRegistry } from '../../pbq/registry'
import { usePbqStats, type PbqItemStats } from '../../store'
import { Badge, Button, Card, EmptyState } from '../ui'
import { percent, shortDate } from './format'
import { PbqRunner } from './PbqRunner'

export interface PbqPageProps {
  /** Defaults to the bundled content; tests pass their own. */
  pbqs?: readonly Pbq[]
  /** The objectives file's domains, for titles, filters and order. */
  domains?: readonly Domain[] | null
  /** Defaults to the app registry; tests register stubs. */
  registry?: PbqRegistry
}

/**
 * The PBQ list (by objective, with best score and last attempt, filterable by
 * type and domain) and, once one is started, the runner.
 */
export function PbqPage({
  pbqs = content.pbqs,
  domains = content.objectives?.domains ?? null,
  registry = pbqRegistry,
}: PbqPageProps) {
  // No PBQs: say so without opening the store.
  if (pbqs.length === 0) {
    return (
      <EmptyState
        title="No PBQs yet"
        description="Performance-based exercises will appear here once they are added."
      />
    )
  }
  return <PbqBrowser pbqs={pbqs} domains={domains} registry={registry} />
}

const selectClass =
  'min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 text-text'

function PbqBrowser({
  pbqs,
  domains,
  registry,
}: {
  pbqs: readonly Pbq[]
  domains: readonly Domain[] | null
  registry: PbqRegistry
}) {
  const stats = usePbqStats(pbqs, domains)
  const [type, setType] = useState<PbqType | ''>('')
  const [domain, setDomain] = useState('')
  const [activeId, setActiveId] = useState<string>()

  const objectiveTitles = useMemo(
    () => new Map((domains ?? []).flatMap((d) => d.objectives.map((o) => [o.id, o.title]))),
    [domains],
  )
  const domainTitles = useMemo(
    () => new Map((domains ?? []).map((d) => [d.id, d.title])),
    [domains],
  )
  const types = (Object.keys(registry) as PbqType[]).filter((t) => pbqs.some((p) => p.type === t))

  const active = pbqs.find((p) => p.id === activeId)
  if (active) {
    return (
      <PbqRunner
        key={active.id}
        pbq={active}
        registry={registry}
        onExit={() => setActiveId(undefined)}
      />
    )
  }

  if (stats.error) {
    return (
      <p role="alert" className="rounded-md border border-danger px-3 py-2 text-danger">
        {stats.error.message}
      </p>
    )
  }
  if (!stats.data) return <p className="text-text-muted">Loading your PBQs...</p>

  const { byObjective, byPbq } = stats.data
  const domainIds = [
    ...new Set([...byObjective.values()].filter((o) => o.pbqs > 0).map((o) => o.domain)),
  ]
  const groups = [...byObjective.values()]
    .filter((o) => domain === '' || o.domain === domain)
    .map((o) => ({
      objective: o,
      items: pbqs.filter((p) => p.objective === o.id && (type === '' || p.type === type)),
    }))
    .filter((g) => g.items.length > 0)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="pbq-type" className="text-sm font-medium">
            Type
          </label>
          <select
            id="pbq-type"
            value={type}
            onChange={(e) => setType(e.target.value as PbqType | '')}
            className={selectClass}
          >
            <option value="">All types</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {registry[t].label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="pbq-domain" className="text-sm font-medium">
            Domain
          </label>
          <select
            id="pbq-domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className={selectClass}
          >
            <option value="">All domains</option>
            {domainIds.map((id) => (
              <option key={id} value={id}>
                {id}
                {domainTitles.get(id) ? ` ${domainTitles.get(id)}` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState title="No matching PBQs" description="Try another type or domain." />
      ) : (
        groups.map(({ objective, items }) => (
          <section
            key={objective.id}
            aria-labelledby={`pbq-objective-${objective.id}`}
            className="flex flex-col gap-2"
          >
            <h2 id={`pbq-objective-${objective.id}`} className="text-lg font-semibold">
              {objective.id}
              {objectiveTitles.get(objective.id) ? ` ${objectiveTitles.get(objective.id)}` : ''}
            </h2>
            <ul className="flex flex-col gap-2">
              {items.map((p) => (
                <li key={p.id}>
                  <PbqRow
                    pbq={p}
                    label={registry[p.type].label}
                    stats={byPbq.get(p.id)}
                    onStart={() => setActiveId(p.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}

function PbqRow({
  pbq,
  label,
  stats,
  onStart,
}: {
  pbq: Pbq
  label: string
  stats: PbqItemStats | undefined
  onStart: () => void
}) {
  const attempted = stats && stats.best !== null
  return (
    <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-1">
        <p className="font-medium">{pbq.prompt}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          <Badge>{label}</Badge>
          {attempted ? (
            <>
              <span data-testid={`${pbq.id}-best`}>Best {percent(stats.best!)}</span>
              <span data-testid={`${pbq.id}-last`}>
                Last {percent(stats.last!)} on {shortDate(stats.lastAttemptAt!)}
              </span>
            </>
          ) : (
            <span data-testid={`${pbq.id}-best`}>Not attempted</span>
          )}
        </div>
      </div>
      <Button onClick={onStart} aria-label={`Start: ${pbq.prompt}`} className="sm:shrink-0">
        Start
      </Button>
    </Card>
  )
}
